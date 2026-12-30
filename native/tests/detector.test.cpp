#include "check.hpp"
#include "detect/detector.hpp"
#include <cstdio>

using namespace detect;
using Clock = std::chrono::steady_clock;

namespace {
constexpr int width = 640, height = 200;

// Draws a line of real text with Windows itself.
std::vector<std::uint8_t> page(const wchar_t *text, int top, const wchar_t *below = L"") {
    BITMAPINFO info{};
    info.bmiHeader = {sizeof info.bmiHeader, width, -height, 1, 32, BI_RGB, 0, 0, 0, 0, 0};
    void *bits{};
    const HDC canvas = CreateCompatibleDC(nullptr);
    const HBITMAP bitmap = CreateDIBSection(canvas, &info, DIB_RGB_COLORS, &bits, nullptr, 0);
    const HFONT font = CreateFontW(-18, 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, 0, 0,
                                   ANTIALIASED_QUALITY, 0, L"Arial");
    SelectObject(canvas, bitmap);
    SelectObject(canvas, font);
    const RECT all{0, 0, width, height};
    FillRect(canvas, &all, static_cast<HBRUSH>(GetStockObject(WHITE_BRUSH)));
    TextOutW(canvas, 40, top, text, static_cast<int>(wcslen(text)));
    TextOutW(canvas, 44, top + 34, below, static_cast<int>(wcslen(below)));
    GdiFlush();
    std::vector<std::uint8_t> gray(width * height);
    for (std::size_t i = 0; i < gray.size(); ++i)
        gray[i] = static_cast<std::uint8_t *>(bits)[4 * i];
    DeleteDC(canvas);
    DeleteObject(font);
    DeleteObject(bitmap);
    return gray;
}
// Waits for the final word on a frame: the count of private texts in it.
int hidden(Detector &detector, std::uint64_t frame) {
    const auto start = Clock::now();
    int last = -1;
    while (Clock::now() - start < std::chrono::milliseconds(700)) {
        if (const auto found = detector.take(); found && found->frame == frame)
            last = found->hidden;
        Sleep(5);
    }
    return last;
}
} // namespace

// The edge of a button or a card is not a line of text.
void edges() {
    const auto text = page(L"Contact maria today", 60);
    CHECK(standsAlone({text.data(), width, height, width}, {36, 57, 240, 85}));
    auto card = page(L"", 0);
    for (int y = 80; y < 100; ++y)
        std::fill_n(&card[std::size_t(y) * width + 40], 360, std::uint8_t{120});
    CHECK(!standsAlone({card.data(), width, height, width}, {36, 88, 404, 103}));
}

int main() {
    edges();
    CHECK(SUCCEEDED(RoInitialize(RO_INIT_MULTITHREADED)));
    const Rules all{true, true, true, {}}, none{false, false, false, {L"nothing"}};
    try {
        // Rules can change many times before the first frame.
        Detector detector(width, height, none);
        for (int i = 0; i < 20; ++i)
            detector.setRules(all);
        Sleep(50);
        const auto secret = page(L"Contact maria@example.com today", 60);
        detector.submit(1, secret.data(), width);
        CHECK(hidden(detector, 1) == 1);
        // The same still picture is checked again after a change.
        detector.setRules(none);
        CHECK(hidden(detector, 1) == 0);
        detector.setRules(all);
        CHECK(hidden(detector, 1) == 1);
        // Moved text is found where it is now.
        const auto moved = page(L"Contact maria@example.com today", 120);
        detector.submit(2, moved.data(), width);
        const auto start = Clock::now();
        std::optional<Detector::Found> found;
        while (!found && Clock::now() - start < std::chrono::seconds(2))
            if (found = detector.take(); !found)
                Sleep(1);
        CHECK(found && found->frame == 2 && !found->boxes.empty());
        CHECK(found->boxes[0].top >= 110 && found->boxes[0].bottom <= 150);
        const auto harmless = page(L"The quick brown fox jumps", 60);
        detector.submit(3, harmless.data(), width);
        CHECK(hidden(detector, 3) == 0);
        // A password has no shape of its own. The name of its field gives it away.
        const auto form = page(L"Your password", 60, L"travel8430");
        detector.submit(6, form.data(), width);
        CHECK(hidden(detector, 6) == 1);
        const auto other = page(L"Your city", 60, L"travel8430");
        detector.submit(7, other.data(), width);
        // The same text stays hidden once it was seen as a password.
        CHECK(hidden(detector, 7) == 1);
        const auto city = page(L"Your city", 60, L"travel8431");
        detector.submit(8, city.data(), width);
        CHECK(hidden(detector, 8) == 0);
        // Faint text is still text.
        auto faint = page(L"Contact maria@example.com today", 60);
        for (auto &pixel : faint)
            pixel = static_cast<std::uint8_t>(255 - (255 - pixel) / 5);
        detector.submit(9, faint.data(), width);
        CHECK(hidden(detector, 9) == 1);
        // Private text that is cut off by the edge, while the rest changes. Its
        // cover must not be added once more for every picture.
        std::size_t covers = 0;
        for (std::uint64_t i = 0; i < 60; ++i) {
            const auto cut = page(L"Contact maria@example.com today", height - 19);
            auto changing = cut;
            for (int y = 20; y < 40; ++y)
                std::fill_n(&changing[std::size_t(y) * width + 40 + i * 4], 8, std::uint8_t{0});
            detector.submit(20 + i, changing.data(), width);
            Sleep(10);
            if (const auto now = detector.take())
                covers = now->boxes.size();
        }
        CHECK(covers >= 1 && covers <= 6);
        // Noise like that of a video: letter-like shapes on uneven shades.
        auto video = page(L"", 0);
        std::uint32_t seed = 7;
        for (int y = 60; y < 90; ++y)
            for (int x = 40; x < 400; ++x) {
                seed = seed * 1664525 + 1013904223;
                const int noise = static_cast<int>(seed >> 24) % 9;
                video[std::size_t(y) * width + x] =
                    static_cast<std::uint8_t>((x / 7 + y / 9) % 3 ? 200 + noise : 60 + noise);
            }
        detector.submit(100, video.data(), width);
        CHECK(hidden(detector, 100) == 0);
    } catch (HRESULT error) {
        CHECK(error == Detector::unavailable);
        std::puts("detector skipped: no readable language");
        return 0;
    }
    // Closing in the middle of work must not hang.
    for (int i = 0; i < 5; ++i) {
        Detector detector(width, height, all);
        const auto secret = page(L"Contact maria@example.com today", 60);
        detector.submit(1, secret.data(), width);
        detector.setRules(all);
    }
    std::puts("detector ok");
}
