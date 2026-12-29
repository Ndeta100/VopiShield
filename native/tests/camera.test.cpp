// Runs the real camera library in this process, the way the Windows camera
// service does, and feeds it through the recorder's real pipe.
#include "../camera/interfaces.hpp"
#include "../recorder/frame_pipe.hpp"
#include "check.hpp"
#include <chrono>
#include <cstdlib>
#include <mfreadwrite.h>
#include <string>
#include <thread>

using vcam::ComPtr;
struct Pixel {
    int y, u, v;
    bool operator==(const Pixel &) const = default;
};
constexpr Pixel cover{nv12::cover.y, nv12::cover.u, nv12::cover.v};
constexpr Pixel pink{nv12::luma(199, 38, 126), nv12::chromaU(199, 38, 126),
                     nv12::chromaV(199, 38, 126)};

static bool ok(HRESULT status) {
    return SUCCEEDED(status);
}

struct Reader {
    ComPtr<IMFSourceReader> reader;
    unsigned width = 1920, height = 1080;

    bool select(unsigned w, unsigned h) {
        ComPtr<IMFMediaType> type;
        width = w;
        height = h;
        return ok(MFCreateMediaType(type.GetAddressOf())) &&
               ok(type->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video)) &&
               ok(type->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_NV12)) &&
               ok(type->SetUINT64(MF_MT_FRAME_SIZE, (UINT64(w) << 32) | h)) &&
               ok(reader->SetCurrentMediaType(0, nullptr, type.Get()));
    }
    // The middle and last pixel must agree: a frame is never half covered.
    Pixel next() {
        for (;;) {
            DWORD flags{};
            ComPtr<IMFSample> sample;
            if (!ok(reader->ReadSample(0, 0, nullptr, &flags, nullptr, sample.GetAddressOf())) ||
                (flags & MF_SOURCE_READERF_ERROR))
                return {-1, -1, -1};
            if (!sample)
                continue;
            ComPtr<IMFMediaBuffer> buffer;
            BYTE *data{};
            DWORD size{};
            sample->ConvertToContiguousBuffer(buffer.GetAddressOf());
            buffer->Lock(&data, nullptr, &size);
            const std::size_t pixels = std::size_t(width) * height;
            Pixel result{-2, int(size), 0};
            if (size == nv12::bytes(width, height) && data[pixels / 2] == data[pixels - 1])
                result = {data[pixels - 1], data[size - 2], data[size - 1]};
            buffer->Unlock();
            return result;
        }
    }
    bool shows(const Pixel &wanted, int frames = 30) {
        while (frames--)
            if (next() == wanted)
                return true;
        return false;
    }
};

int wmain(int argc, wchar_t **argv) {
    CHECK(argc == 2);
    CHECK(ok(CoInitializeEx(nullptr, COINIT_MULTITHREADED)));
    CHECK(ok(MFStartup(MF_VERSION)));
    const HMODULE library = LoadLibraryW(argv[1]);
    CHECK(library);
    using GetClass = HRESULT(STDAPICALLTYPE *)(REFCLSID, REFIID, LPVOID *);
    GetClass getClass{};
    const auto symbol = GetProcAddress(library, "DllGetClassObject");
    std::memcpy(&getClass, &symbol, sizeof getClass);
    CHECK(getClass);

    ComPtr<IClassFactory> factory;
    ComPtr<IMFActivate> activate;
    ComPtr<IMFMediaSource> source;
    CHECK(!ok(getClass(IID_IMFActivate, IID_IClassFactory, (void **)factory.GetAddressOf())));
    CHECK(ok(getClass(vcam::classId, IID_IClassFactory, (void **)factory.GetAddressOf())));
    CHECK(ok(factory->CreateInstance(nullptr, IID_IMFActivate, (void **)activate.GetAddressOf())));
    CHECK(ok(activate->ActivateObject(IID_IMFMediaSource, (void **)source.GetAddressOf())));
    for (const GUID &id :
         {vcam::sourceExId, vcam::serviceId, vcam::ksControlId, vcam::allocatorId}) {
        ComPtr<IUnknown> extra;
        CHECK(ok(source->QueryInterface(id, (void **)extra.GetAddressOf())));
    }

    Reader view;
    CHECK(
        ok(MFCreateSourceReaderFromMediaSource(source.Get(), nullptr, view.reader.GetAddressOf())));
    CHECK(view.select(1920, 1080));
    CHECK(view.next() == cover); // Nothing is running yet.

    // Frames arrive at 30 fps in real time.
    const auto begin = std::chrono::steady_clock::now();
    for (int i = 0; i < 30; ++i)
        view.next();
    const double seconds =
        std::chrono::duration<double>(std::chrono::steady_clock::now() - begin).count();
    std::printf("30 frames in %.2f s\n", seconds);
    CHECK(seconds > 0.85 && seconds < 1.4);

    enum { covering, showing, silent };
    std::atomic<int> mode{covering};
    std::atomic<bool> running{true};
    const std::vector<std::uint32_t> picture(1280 * 720, 0xffc7267e);
    {
        FramePipe pipe;
        pipe.start();
        std::thread clock([&] {
            while (running) {
                if (mode != silent)
                    pipe.publish(mode == showing ? picture.data() : nullptr, 1280, 720);
                Sleep(33);
            }
        });
        for (int i = 0; i < 10; ++i)
            CHECK(view.next() == cover);
        mode = showing;
        CHECK(view.shows(pink)); // 720p output scaled to a 1080p camera.
        mode = covering;
        CHECK(view.shows(cover, 8));
        for (int i = 0; i < 10; ++i)
            CHECK(view.next() == cover);
        mode = showing;
        CHECK(view.shows(pink));
        CHECK(view.select(1280, 720)); // Apps may switch size while running.
        CHECK(view.shows(pink));
        mode = silent; // A stalled recorder.
        CHECK(view.shows(cover, 15));
        for (int i = 0; i < 10; ++i)
            CHECK(view.next() == cover);
        mode = showing;
        CHECK(view.shows(pink));
        running = false;
        clock.join();
    }
    CHECK(view.shows(cover, 15)); // The recorder exited.

    // Hostile data on the pipe must not get past the header check.
    Handle fake;
    fake.value = CreateNamedPipeW(camera::pipeName, PIPE_ACCESS_OUTBOUND, PIPE_TYPE_BYTE, 1, 4096,
                                  0, 0, nullptr);
    CHECK(fake.value != INVALID_HANDLE_VALUE);
    ConnectNamedPipe(fake.value, nullptr);
    const camera::Header bad{camera::magic, 0xffffffff, 0xffffffff, 0};
    DWORD sent{};
    WriteFile(fake.value, &bad, sizeof bad, &sent, nullptr);
    for (int i = 0; i < 5; ++i)
        CHECK(view.next() == cover);

    view.reader.Reset();
    CHECK(source->Shutdown() == static_cast<HRESULT>(0xC00D3E85)); // Already shut down.
    source.Reset();
    activate->ShutdownObject();
    activate.Reset();
    factory.Reset();
    const auto unload = GetProcAddress(library, "DllCanUnloadNow");
    HRESULT(STDAPICALLTYPE * canUnload)(){};
    std::memcpy(&canUnload, &unload, sizeof canUnload);
    // No leaked objects. Media Foundation drops its last references late.
    int waits = 0;
    while (canUnload() != S_OK && ++waits < 100)
        Sleep(20);
    std::printf("Unloadable after %d ms\n", waits * 20);
    CHECK(waits < 100);
    MFShutdown();
    std::puts("Camera passed");
    return 0;
}
