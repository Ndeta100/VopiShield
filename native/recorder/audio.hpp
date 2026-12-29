#pragma once
#include "adopt.hpp"
#include "abi.hpp"
#include "handle.hpp"
#include "samples.hpp"
#include <atomic>
#include <audioclient.h>
#include <cstring>
#include <deque>
#include <mmdeviceapi.h>
#include <mutex>
#include <sddl.h>
#include <stdexcept>
#include <string>
#include <vector>

// Process loopback metadata, declared here so the same source builds with
// MinGW and the Windows SDK. Requires Windows 10 build 20348 or Windows 11.
namespace loopback {
constexpr GUID handlerId{
    0x41d949ab, 0x9862, 0x444a, {0x80, 0xf6, 0xc2, 0x61, 0x33, 0x4d, 0xa5, 0xeb}};
constexpr GUID agileId{
    0x94ea2b94, 0xe9cc, 0x49e0, {0xc0, 0xff, 0xee, 0x64, 0xca, 0x8f, 0x5b, 0x90}};
constexpr GUID clientId{
    0x1cb9ad4c, 0xdbfa, 0x4c32, {0xb1, 0x78, 0xc2, 0xf5, 0x68, 0xa7, 0x03, 0xb2}};
constexpr GUID captureId{
    0xc8adbd64, 0xe71e, 0x48a0, {0xa4, 0xde, 0x18, 0x5c, 0x39, 0x5c, 0xd3, 0x17}};
struct Operation : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE GetActivateResult(HRESULT *, IUnknown **) = 0;
};
struct Completion : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE ActivateCompleted(Operation *) = 0;
};
struct Parameters {
    INT32 type;
    DWORD process;
    INT32 mode;
};
using Activate = HRESULT(WINAPI *)(LPCWSTR, REFIID, PROPVARIANT *, Completion *, Operation **);

// Windows calls back on its own thread and may release this object late.
class Handler final : public Completion {
    std::atomic<ULONG> references{1};

public:
    Handle done;
    Handler() { done.value = CreateEventW(nullptr, TRUE, FALSE, nullptr); }
    virtual ~Handler() = default;
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id, void **out) override {
        if (!IsEqualGUID(id, IID_IUnknown) && !IsEqualGUID(id, handlerId) &&
            !IsEqualGUID(id, agileId)) {
            *out = nullptr;
            return E_NOINTERFACE;
        }
        *out = this;
        AddRef();
        return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return ++references; }
    ULONG STDMETHODCALLTYPE Release() override {
        const ULONG left = --references;
        if (!left)
            delete this;
        return left;
    }
    HRESULT STDMETHODCALLTYPE ActivateCompleted(Operation *) override {
        SetEvent(done.value);
        return S_OK;
    }
};
} // namespace loopback

inline WAVEFORMATEX waveFormat() {
    WAVEFORMATEX format{};
    format.wFormatTag = WAVE_FORMAT_PCM;
    format.nChannels = Samples::channels;
    format.nSamplesPerSec = Samples::rate;
    format.wBitsPerSample = 16;
    format.nBlockAlign = sizeof(Samples::Frame);
    format.nAvgBytesPerSec = Samples::rate * sizeof(Samples::Frame);
    return format;
}

// Captures one app and its child processes. Never the microphone or the rest
// of the system.
class AppAudio {
    wgc::ComPtr<IAudioClient> client;
    wgc::ComPtr<IAudioCaptureClient> capture;
    Handle event;

public:
    void start(HWND window) {
        DWORD process{};
        if (!GetWindowThreadProcessId(window, &process) || !process)
            throw E_HANDLE;
        const HMODULE module =
            LoadLibraryExW(L"mmdevapi.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
        const auto symbol =
            module ? GetProcAddress(module, "ActivateAudioInterfaceAsync") : nullptr;
        if (!symbol)
            throw E_NOINTERFACE;
        loopback::Activate activate{};
        static_assert(sizeof activate == sizeof symbol);
        std::memcpy(&activate, &symbol, sizeof activate);

        loopback::Parameters parameters{1, process, 0};
        PROPVARIANT value{};
        value.vt = VT_BLOB;
        value.blob.cbSize = sizeof parameters;
        value.blob.pBlobData = reinterpret_cast<BYTE *>(&parameters);
        wgc::ComPtr<loopback::Handler> handler;
        handler = adopt(new loopback::Handler());
        wgc::ComPtr<loopback::Operation> operation;
        wgc::check(activate(L"VAD\\Process_Loopback", loopback::clientId, &value, handler.Get(),
                            operation.GetAddressOf()));
        if (WaitForSingleObject(handler->done.value, 3000) != WAIT_OBJECT_0)
            throw E_ABORT;
        HRESULT result = E_FAIL;
        wgc::ComPtr<IUnknown> unknown;
        wgc::check(operation->GetActivateResult(&result, unknown.GetAddressOf()));
        wgc::check(result);
        wgc::check(unknown->QueryInterface(loopback::clientId,
                                           reinterpret_cast<void **>(client.GetAddressOf())));
        const WAVEFORMATEX format = waveFormat();
        wgc::check(
            client->Initialize(AUDCLNT_SHAREMODE_SHARED,
                               AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK,
                               2000000, 0, &format, nullptr));
        event.value = CreateEventW(nullptr, FALSE, FALSE, nullptr);
        wgc::check(client->SetEventHandle(event.value));
        wgc::check(client->GetService(loopback::captureId,
                                      reinterpret_cast<void **>(capture.GetAddressOf())));
        wgc::check(client->Start());
    }
    ~AppAudio() {
        if (client)
            client->Stop();
    }
    void poll(Samples &samples) {
        for (;;) {
            UINT32 waiting{};
            wgc::check(capture->GetNextPacketSize(&waiting));
            if (!waiting)
                return;
            BYTE *data{};
            UINT32 frames{};
            DWORD flags{};
            wgc::check(capture->GetBuffer(&data, &frames, &flags, nullptr, nullptr));
            samples.push(flags & AUDCLNT_BUFFERFLAGS_SILENT
                             ? nullptr
                             : reinterpret_cast<const Samples::Frame *>(data),
                         frames);
            wgc::check(capture->ReleaseBuffer(frames));
        }
    }
};

// Feeds FFmpeg's second input. A thread owns the pipe so that a slow muxer
// can never hold up the video clock.
class AudioPipe {
    Handle pipe, wake, thread;
    std::mutex lock;
    std::deque<std::vector<Samples::Frame>> queue;
    bool finished{};

    static DWORD WINAPI run(void *data) {
        auto *self = static_cast<AudioPipe *>(data);
        if (!ConnectNamedPipe(self->pipe.value, nullptr) && GetLastError() != ERROR_PIPE_CONNECTED)
            return 1;
        for (;;) {
            std::vector<Samples::Frame> block;
            {
                std::lock_guard guard(self->lock);
                if (!self->queue.empty()) {
                    block = std::move(self->queue.front());
                    self->queue.pop_front();
                } else if (self->finished)
                    break;
            }
            if (block.empty()) {
                WaitForSingleObject(self->wake.value, 50);
                continue;
            }
            const char *bytes = reinterpret_cast<const char *>(block.data());
            DWORD left = static_cast<DWORD>(block.size() * sizeof(Samples::Frame));
            while (left) {
                DWORD sent{};
                if (!WriteFile(self->pipe.value, bytes, left, &sent, nullptr) || !sent)
                    return 1;
                bytes += sent;
                left -= sent;
            }
        }
        FlushFileBuffers(self->pipe.value);
        return 0;
    }

public:
    std::wstring name;

    void start() {
        GUID id{};
        wgc::check(CoCreateGuid(&id));
        wchar_t text[40]{};
        StringFromGUID2(id, text, 40);
        name = std::wstring(L"\\\\.\\pipe\\vopishield-audio-") + std::wstring(text + 1, 36);
        // Only the current user may open the pipe, and only once.
        SECURITY_ATTRIBUTES security{sizeof(SECURITY_ATTRIBUTES), nullptr, FALSE};
        if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(
                L"D:P(A;;GA;;;OW)", SDDL_REVISION_1, &security.lpSecurityDescriptor, nullptr))
            throw std::runtime_error("security");
        pipe.value = CreateNamedPipeW(
            name.c_str(), PIPE_ACCESS_OUTBOUND | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_TYPE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS, 1, 1 << 16, 0, 0, &security);
        LocalFree(security.lpSecurityDescriptor);
        wake.value = CreateEventW(nullptr, FALSE, FALSE, nullptr);
        if (pipe.value == INVALID_HANDLE_VALUE || !wake.value)
            throw std::runtime_error("audio pipe");
        thread.value = CreateThread(nullptr, 0, run, this, 0, nullptr);
        if (!thread.value)
            throw std::runtime_error("audio thread");
    }
    void write(std::vector<Samples::Frame> block) {
        {
            std::lock_guard guard(lock);
            // Ten seconds behind means the muxer is stuck, not slow.
            if (queue.size() > 600)
                throw std::runtime_error("audio backlog");
            queue.push_back(std::move(block));
        }
        SetEvent(wake.value);
    }
    void finish() {
        if (!thread.value)
            return;
        {
            std::lock_guard guard(lock);
            finished = true;
        }
        SetEvent(wake.value);
        // FFmpeg may have exited without ever opening or draining the pipe.
        if (WaitForSingleObject(thread.value, 3000) != WAIT_OBJECT_0) {
            CancelSynchronousIo(thread.value);
            WaitForSingleObject(thread.value, INFINITE);
        }
        thread.close();
        pipe.close();
    }
    ~AudioPipe() { finish(); }
};
