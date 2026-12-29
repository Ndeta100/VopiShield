#pragma once
#include "abi.hpp"
#include "lines.hpp"
#include "rules.hpp"
#include <memory>
#include <string>
#include <vector>

// Reads one line of text with the recognizer built into Windows. Everything
// stays on this computer. Only the vtable prefixes used here are declared.
namespace detect {
using Microsoft::WRL::ComPtr;

namespace winrt {
struct Rect {
    float x, y, width, height;
};
struct Buffer : IInspectable {
    virtual HRESULT STDMETHODCALLTYPE get_Capacity(UINT32 *) = 0;
    virtual HRESULT STDMETHODCALLTYPE get_Length(UINT32 *) = 0;
    virtual HRESULT STDMETHODCALLTYPE put_Length(UINT32) = 0;
};
struct ByteAccess : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE Data(std::uint8_t **) = 0;
};
struct BitmapStatics : IInspectable {
    virtual HRESULT STDMETHODCALLTYPE Copy(IInspectable *, IInspectable **) = 0;
    virtual HRESULT STDMETHODCALLTYPE Convert(IInspectable *, INT32, IInspectable **) = 0;
    virtual HRESULT STDMETHODCALLTYPE ConvertWithAlpha(IInspectable *, INT32, INT32,
                                                       IInspectable **) = 0;
    virtual HRESULT STDMETHODCALLTYPE CreateCopyFromBuffer(IInspectable *, INT32, INT32, INT32,
                                                           IInspectable **) = 0;
};
template <class T> struct List : IInspectable {
    virtual HRESULT STDMETHODCALLTYPE GetAt(UINT32, T **) = 0;
    virtual HRESULT STDMETHODCALLTYPE get_Size(UINT32 *) = 0;
};
struct OcrWord : IInspectable {
    virtual HRESULT STDMETHODCALLTYPE get_BoundingRect(Rect *) = 0;
    virtual HRESULT STDMETHODCALLTYPE get_Text(HSTRING *) = 0;
};
struct OcrLine : IInspectable {
    virtual HRESULT STDMETHODCALLTYPE get_Words(List<OcrWord> **) = 0;
};
struct OcrResult : IInspectable {
    virtual HRESULT STDMETHODCALLTYPE get_Lines(List<OcrLine> **) = 0;
};
struct Operation : IInspectable {
    virtual HRESULT STDMETHODCALLTYPE put_Completed(IUnknown *) = 0;
    virtual HRESULT STDMETHODCALLTYPE get_Completed(IUnknown **) = 0;
    virtual HRESULT STDMETHODCALLTYPE GetResults(OcrResult **) = 0;
};
struct AsyncInfo : IInspectable {
    virtual HRESULT STDMETHODCALLTYPE get_Id(UINT32 *) = 0;
    virtual HRESULT STDMETHODCALLTYPE get_Status(INT32 *) = 0;
};
struct Engine : IInspectable {
    virtual HRESULT STDMETHODCALLTYPE RecognizeAsync(IInspectable *, Operation **) = 0;
};
struct EngineStatics : IInspectable {
    virtual HRESULT STDMETHODCALLTYPE get_MaxImageDimension(UINT32 *) = 0;
    virtual HRESULT STDMETHODCALLTYPE get_AvailableRecognizerLanguages(IInspectable **) = 0;
    virtual HRESULT STDMETHODCALLTYPE IsLanguageSupported(IInspectable *, boolean *) = 0;
    virtual HRESULT STDMETHODCALLTYPE TryCreateFromLanguage(IInspectable *, Engine **) = 0;
    virtual HRESULT STDMETHODCALLTYPE TryCreateFromUserProfileLanguages(Engine **) = 0;
};
constexpr GUID engineStaticsId{
    0x5bffa85a, 0x3384, 0x3540, {0x99, 0x40, 0x69, 0x91, 0x20, 0xd4, 0x28, 0xa8}};
constexpr GUID bitmapStaticsId{
    0xdf0385db, 0x672f, 0x4a9d, {0x80, 0x6e, 0xc2, 0x44, 0x2f, 0x34, 0x3e, 0x86}};
constexpr GUID bufferId{
    0x905a0fe0, 0xbc53, 0x11df, {0x8c, 0x49, 0x00, 0x1e, 0x4f, 0xc6, 0x86, 0xda}};
constexpr GUID byteAccessId{
    0x905a0fef, 0xbc53, 0x11df, {0x8c, 0x49, 0x00, 0x1e, 0x4f, 0xc6, 0x86, 0xda}};
constexpr GUID asyncInfoId{
    0x00000036, 0x0000, 0x0000, {0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46}};

// Lends pixels to Windows for the length of one call, which copies them.
class Pixels final : public Buffer, public ByteAccess {
    std::vector<std::uint8_t> &bytes;
    LONG references = 1;

public:
    explicit Pixels(std::vector<std::uint8_t> &data) : bytes(data) {}
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id, void **out) override {
        if (id == byteAccessId)
            *out = static_cast<ByteAccess *>(this);
        else if (id == bufferId || id == __uuidof(IInspectable) || id == __uuidof(IUnknown) ||
                 id == __uuidof(IAgileObject))
            *out = static_cast<Buffer *>(this);
        else {
            *out = nullptr;
            return E_NOINTERFACE;
        }
        AddRef();
        return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&references); }
    ULONG STDMETHODCALLTYPE Release() override {
        const LONG left = InterlockedDecrement(&references);
        if (!left)
            delete this;
        return left;
    }
    HRESULT STDMETHODCALLTYPE GetIids(ULONG *count, IID **ids) override {
        *count = 0;
        *ids = nullptr;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetRuntimeClassName(HSTRING *name) override {
        *name = nullptr;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetTrustLevel(TrustLevel *level) override {
        *level = BaseTrust;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE get_Capacity(UINT32 *size) override { return get_Length(size); }
    HRESULT STDMETHODCALLTYPE get_Length(UINT32 *size) override {
        *size = static_cast<UINT32>(bytes.size());
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE put_Length(UINT32) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE Data(std::uint8_t **data) override {
        *data = bytes.data();
        return S_OK;
    }
};
} // namespace winrt

#ifndef CREATE_WAITABLE_TIMER_HIGH_RESOLUTION
#define CREATE_WAITABLE_TIMER_HIGH_RESOLUTION 0x00000002
#endif

// One per thread. The thread must have called RoInitialize.
class LineReader {
    static constexpr INT32 gray8 = 62;
    static constexpr int margin = 12, smallest = 48;
    ComPtr<winrt::Engine> engine;
    ComPtr<winrt::BitmapStatics> bitmaps;
    std::vector<std::uint8_t> page;
    struct CloseTimer {
        void operator()(void *handle) const { CloseHandle(handle); }
    };
    std::unique_ptr<void, CloseTimer> timer{CreateWaitableTimerExW(
        nullptr, nullptr, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, TIMER_ALL_ACCESS)};

    // Dark text on a light page of its own, enlarged to a size that reads well.
    // A lone word is often skipped, but not when the line appears twice.
    void prepare(const Gray &image, const Box &box, int scale, int copies, int &width,
                 int &height) {
        const int w = box.width() * scale, h = box.height() * scale;
        width = std::max(smallest, w + 2 * margin);
        const int step = h + margin;
        height = std::max(smallest, copies * step + margin);
        int histogram[256]{};
        for (int y = box.top; y < box.bottom; ++y)
            for (int x = box.left; x < box.right; ++x)
                ++histogram[image.row(y)[x]];
        // The most common shade is the background.
        const int background =
            static_cast<int>(std::max_element(histogram, histogram + 256) - histogram);
        const bool invert = background < 128;
        // Faint text reads as well as any other once it is made dark. Look on
        // the side that has most of the ink, and leave out single odd pixels.
        int darkest = invert ? 255 : 0;
        const int odd = std::max(2, box.width() * box.height() / 200);
        for (int seen = 0; darkest != background; darkest += invert ? -1 : 1)
            if ((seen += histogram[darkest]) >= odd)
                break;
        const int strength = std::max(24, std::abs(darkest - background));
        std::uint8_t shades[256];
        for (int i = 0; i < 256; ++i) {
            const int away = invert ? i - background : background - i;
            shades[i] = static_cast<std::uint8_t>(std::clamp(235 - away * 215 / strength, 0, 255));
        }
        const auto shade = [&](int value) { return shades[value]; };
        page.assign(std::size_t(width) * height, shade(background));
        for (int y = 0; y < h; ++y) {
            const int sy = std::max(0, (2 * y + 1) * 128 / scale - 128);
            const int y0 = box.top + (sy >> 8), y1 = std::min(y0 + 1, box.bottom - 1);
            const int fy = sy & 255;
            const auto *a = image.row(y0), *b = image.row(y1);
            auto *out = &page[std::size_t(y + margin) * width + margin];
            for (int x = 0; x < w; ++x) {
                const int sx = std::max(0, (2 * x + 1) * 128 / scale - 128);
                const int x0 = box.left + (sx >> 8), x1 = std::min(x0 + 1, box.right - 1);
                const int fx = sx & 255;
                const int top = a[x0] * (256 - fx) + a[x1] * fx;
                const int low = b[x0] * (256 - fx) + b[x1] * fx;
                out[x] = shade((top * (256 - fy) + low * fy) >> 16);
            }
        }
        for (int copy = 1; copy < copies; ++copy)
            std::copy_n(&page[std::size_t(margin) * width], std::size_t(h) * width,
                        &page[std::size_t(margin + copy * step) * width]);
    }

public:
    LineReader() {
        const auto statics = wgc::factory<winrt::EngineStatics>(L"Windows.Media.Ocr.OcrEngine",
                                                                winrt::engineStaticsId);
        wgc::check(statics->TryCreateFromUserProfileLanguages(engine.GetAddressOf()));
        // Null when no installed language can be read.
        if (!engine)
            throw static_cast<HRESULT>(E_NOINTERFACE);
        bitmaps = wgc::factory<winrt::BitmapStatics>(L"Windows.Graphics.Imaging.SoftwareBitmap",
                                                     winrt::bitmapStaticsId);
    }
    // Positions are pixels from the left edge of the box.
    std::vector<Word> read(const Gray &image, const Box &box, int scale, int copies = 1) {
        int width{}, height{};
        prepare(image, box, scale, copies, width, height);
        ComPtr<winrt::Pixels> pixels;
        *pixels.GetAddressOf() = new winrt::Pixels(page);
        ComPtr<IInspectable> bitmap;
        wgc::check(bitmaps->CreateCopyFromBuffer(static_cast<winrt::Buffer *>(pixels.Get()), gray8,
                                                 width, height, bitmap.GetAddressOf()));
        ComPtr<winrt::Operation> operation;
        wgc::check(engine->RecognizeAsync(bitmap.Get(), operation.GetAddressOf()));
        ComPtr<winrt::AsyncInfo> info;
        wgc::check(operation->QueryInterface(winrt::asyncInfoId,
                                             reinterpret_cast<void **>(info.GetAddressOf())));
        INT32 status{}; // 0 while running, 1 when completed
        const auto start = GetTickCount64();
        while (SUCCEEDED(info->get_Status(&status)) && status == 0) {
            if (GetTickCount64() - start > 2000)
                throw E_ABORT;
            LARGE_INTEGER due;
            due.QuadPart = -5000; // half a millisecond
            if (!timer || !SetWaitableTimer(timer.get(), &due, 0, nullptr, nullptr, FALSE) ||
                WaitForSingleObject(timer.get(), 20) != WAIT_OBJECT_0)
                Sleep(1);
        }
        ComPtr<winrt::OcrResult> result;
        wgc::check(operation->GetResults(result.GetAddressOf()));
        wgc::close(bitmap.Get());
        std::vector<std::vector<Word>> found(copies);
        ComPtr<winrt::List<winrt::OcrLine>> lines;
        wgc::check(result->get_Lines(lines.GetAddressOf()));
        UINT32 lineCount{};
        wgc::check(lines->get_Size(&lineCount));
        for (UINT32 i = 0; i < lineCount; ++i) {
            ComPtr<winrt::OcrLine> line;
            ComPtr<winrt::List<winrt::OcrWord>> list;
            UINT32 count{};
            wgc::check(lines->GetAt(i, line.GetAddressOf()));
            wgc::check(line->get_Words(list.GetAddressOf()));
            wgc::check(list->get_Size(&count));
            for (UINT32 j = 0; j < count; ++j) {
                ComPtr<winrt::OcrWord> word;
                winrt::Rect rect{};
                HSTRING text{};
                wgc::check(list->GetAt(j, word.GetAddressOf()));
                wgc::check(word->get_BoundingRect(&rect));
                wgc::check(word->get_Text(&text));
                UINT32 length{};
                const wchar_t *raw = WindowsGetStringRawBuffer(text, &length);
                const int middle = static_cast<int>(rect.y + rect.height / 2) - margin / 2;
                auto &words =
                    found[std::clamp(middle / (box.height() * scale + margin), 0, copies - 1)];
                words.push_back({std::wstring(raw, length), (rect.x - margin) / scale,
                                 (rect.x + rect.width - margin) / scale});
                WindowsDeleteString(text);
            }
        }
        const auto length = [](const std::vector<Word> &list) {
            std::size_t sum = 0;
            for (const Word &word : list)
                sum += word.text.size();
            return sum;
        };
        auto words =
            *std::max_element(found.begin(), found.end(),
                              [&](const auto &a, const auto &b) { return length(a) < length(b); });
        std::sort(words.begin(), words.end(),
                  [](const Word &a, const Word &b) { return a.left < b.left; });
        return words;
    }
};
} // namespace detect
