#include "check.hpp"
#include "detect/detector.hpp"
#include <cstdio>

using namespace detect;
using Clock = std::chrono::steady_clock;

namespace {
constexpr int width = 640, height = 200;

// Draws a line of real text with Windows itself.
std::vector<std::uint8_t> page(const wchar_t *text, int top) {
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

int main() {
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
