#pragma once
#include "adopt.hpp"
#include "interfaces.hpp"
#include "receiver.hpp"
#include <deque>
#include <mutex>
#include <new>

namespace vcam {
inline std::atomic<long> objects{0};

// Reference counting for objects with several COM bases.
class Counted {
    std::atomic<ULONG> references{1};

protected:
    Counted() { ++objects; }
    virtual ~Counted() { --objects; }
    ULONG retain() { return ++references; }
    ULONG drop() {
        const ULONG left = --references;
        if (!left)
            delete this;
        return left;
    }
};
#define VCAM_REFERENCES                                                                            \
    ULONG STDMETHODCALLTYPE AddRef() override {                                                    \
        return retain();                                                                           \
    }                                                                                              \
    ULONG STDMETHODCALLTYPE Release() override {                                                   \
        return drop();                                                                             \
    }
#define VCAM_TRY(call)                                                                             \
    do {                                                                                           \
        const HRESULT status_ = (call);                                                            \
        if (FAILED(status_))                                                                       \
            return status_;                                                                        \
    } while (false)

constexpr UINT32 frameRate = 30;
constexpr LONGLONG frameTime = 10000000 / frameRate;
struct Size {
    UINT32 width, height;
};
constexpr Size sizes[]{{1920, 1080}, {1280, 720}};

inline HRESULT describe(IMFAttributes *attributes) {
    VCAM_TRY(attributes->SetGUID(streamCategory, videoCapture));
    VCAM_TRY(attributes->SetUINT32(streamId, 0));
    VCAM_TRY(attributes->SetUINT32(streamShared, 1));
    return attributes->SetUINT32(streamSourceTypes, 1); // Color camera.
}
inline HRESULT createType(Size size, IMFMediaType **out) {
    ComPtr<IMFMediaType> type;
    VCAM_TRY(MFCreateMediaType(type.GetAddressOf()));
    VCAM_TRY(type->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video));
    VCAM_TRY(type->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_NV12));
    VCAM_TRY(type->SetUINT64(MF_MT_FRAME_SIZE, (UINT64(size.width) << 32) | size.height));
    VCAM_TRY(type->SetUINT64(MF_MT_FRAME_RATE, (UINT64(frameRate) << 32) | 1));
    VCAM_TRY(type->SetUINT64(MF_MT_PIXEL_ASPECT_RATIO, (UINT64(1) << 32) | 1));
    VCAM_TRY(type->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive));
    VCAM_TRY(type->SetUINT32(MF_MT_ALL_SAMPLES_INDEPENDENT, TRUE));
    VCAM_TRY(type->SetUINT32(MF_MT_FIXED_SIZE_SAMPLES, TRUE));
    VCAM_TRY(type->SetUINT32(MF_MT_DEFAULT_STRIDE, size.width));
    VCAM_TRY(type->SetUINT32(MF_MT_SAMPLE_SIZE, UINT32(nv12::bytes(size.width, size.height))));
    VCAM_TRY(type->SetUINT32(MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709));
    VCAM_TRY(type->SetUINT32(MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235));
    VCAM_TRY(type->SetUINT32(MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709));
    VCAM_TRY(type->SetUINT32(MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709));
    *out = type.Detach();
    return S_OK;
}

// Forwards the event interface to a Media Foundation queue.
#define VCAM_EVENTS(guard, queue)                                                                  \
    HRESULT STDMETHODCALLTYPE GetEvent(DWORD flags, IMFMediaEvent **event) override {              \
        ComPtr<IMFMediaEventQueue> target;                                                         \
        {                                                                                          \
            std::lock_guard hold(guard);                                                           \
            target = queue;                                                                        \
        }                                                                                          \
        /* May block, so never hold the lock here. */                                              \
        return target ? target->GetEvent(flags, event) : shutDown;                                 \
    }                                                                                              \
    HRESULT STDMETHODCALLTYPE BeginGetEvent(IMFAsyncCallback *callback, IUnknown *context)         \
        override {                                                                                 \
        std::lock_guard hold(guard);                                                               \
        return queue ? queue->BeginGetEvent(callback, context) : shutDown;                         \
    }                                                                                              \
    HRESULT STDMETHODCALLTYPE EndGetEvent(IMFAsyncResult *result, IMFMediaEvent **event)           \
        override {                                                                                 \
        std::lock_guard hold(guard);                                                               \
        return queue ? queue->EndGetEvent(result, event) : shutDown;                               \
    }                                                                                              \
    HRESULT STDMETHODCALLTYPE QueueEvent(MediaEventType type, REFGUID extended, HRESULT status,    \
                                         const PROPVARIANT *value) override {                      \
        std::lock_guard hold(guard);                                                               \
        return queue ? queue->QueueEventParamVar(type, extended, status, value) : shutDown;        \
    }

// The camera's single video stream. A thread answers sample requests at the
// frame rate, whether or not VopiShield is running.
class Stream final : public Counted, public MediaStream2 {
    std::mutex lock;
    ComPtr<IMFMediaEventQueue> queue;
    ComPtr<IMFStreamDescriptor> descriptor;
    IMFMediaSource *owner; // Cleared by shutdown(). The owner outlives it.
    std::deque<ComPtr<IUnknown>> requests;
    Handle wake, thread;
    FrameReceiver frames;
    Size size = sizes[0];
    int state = 0; // 0 stopped, 1 paused, 2 running.
    bool ending{};

    HRESULT sample(IUnknown *token, IMFSample **out) {
        const DWORD length = DWORD(nv12::bytes(size.width, size.height));
        ComPtr<IMFMediaBuffer> buffer;
        ComPtr<IMFSample> result;
        BYTE *data{};
        VCAM_TRY(MFCreateMemoryBuffer(length, buffer.GetAddressOf()));
        VCAM_TRY(buffer->Lock(&data, nullptr, nullptr));
        bool drawn = true;
        try {
            frames.draw(data, size.width, size.height);
        } catch (...) {
            drawn = false;
        }
        VCAM_TRY(buffer->Unlock());
        if (!drawn)
            return E_OUTOFMEMORY;
        VCAM_TRY(buffer->SetCurrentLength(length));
        VCAM_TRY(MFCreateSample(result.GetAddressOf()));
        VCAM_TRY(result->AddBuffer(buffer.Get()));
        VCAM_TRY(result->SetSampleTime(MFGetSystemTime()));
        VCAM_TRY(result->SetSampleDuration(frameTime));
        if (token)
            VCAM_TRY(result->SetUnknown(sampleToken, token));
        *out = result.Detach();
        return S_OK;
    }
    void deliver() {
        LONGLONG due = MFGetSystemTime();
        for (;;) {
            WaitForSingleObject(wake.value, INFINITE);
            for (;;) {
                const LONGLONG early = due - MFGetSystemTime();
                if (early > 0)
                    Sleep(DWORD(early / 10000) + 1);
                std::lock_guard hold(lock);
                if (ending)
                    return;
                if (state != 2 || requests.empty())
                    break;
                const ComPtr<IUnknown> token = requests.front();
                requests.pop_front();
                ComPtr<IMFSample> next;
                const HRESULT status = sample(token.Get(), next.GetAddressOf());
                if (SUCCEEDED(status))
                    queue->QueueEventParamUnk(MEMediaSample, GUID_NULL, S_OK, next.Get());
                else
                    queue->QueueEventParamVar(MEError, GUID_NULL, status, nullptr);
                // Do not race to catch up after a pause.
                due = std::max(due + frameTime, MFGetSystemTime() - frameTime);
            }
        }
    }
    static DWORD WINAPI run(void *data) {
        static_cast<Stream *>(data)->deliver();
        return 0;
    }

public:
    explicit Stream(IMFMediaSource *source) : owner(source) {}
    VCAM_REFERENCES
    VCAM_EVENTS(lock, queue)
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id, void **out) override {
        if (!out)
            return E_POINTER;
        *out = nullptr;
        if (!IsEqualGUID(id, IID_IUnknown) && !IsEqualGUID(id, IID_IMFMediaEventGenerator) &&
            !IsEqualGUID(id, streamInterfaceId) && !IsEqualGUID(id, stream2Id))
            return E_NOINTERFACE;
        *out = static_cast<MediaStream2 *>(this);
        retain();
        return S_OK;
    }
    HRESULT initialize() {
        VCAM_TRY(MFCreateEventQueue(queue.GetAddressOf()));
        ComPtr<IMFMediaType> types[2];
        IMFMediaType *list[2]{};
        for (int i = 0; i < 2; ++i) {
            VCAM_TRY(createType(sizes[i], types[i].GetAddressOf()));
            list[i] = types[i].Get();
        }
        VCAM_TRY(MFCreateStreamDescriptor(0, 2, list, descriptor.GetAddressOf()));
        ComPtr<IMFMediaTypeHandler> handler;
        VCAM_TRY(descriptor->GetMediaTypeHandler(handler.GetAddressOf()));
        VCAM_TRY(handler->SetCurrentMediaType(list[0]));
        VCAM_TRY(describe(descriptor.Get()));
        wake.value = CreateEventW(nullptr, FALSE, FALSE, nullptr);
        thread.value = wake.value ? CreateThread(nullptr, 0, run, this, 0, nullptr) : nullptr;
        return thread.value ? S_OK : E_OUTOFMEMORY;
    }
    IMFStreamDescriptor *details() const { return descriptor.Get(); }
    HRESULT start(IMFMediaType *type) {
        UINT64 packed{};
        VCAM_TRY(type->GetUINT64(MF_MT_FRAME_SIZE, &packed));
        const Size wanted{UINT32(packed >> 32), UINT32(packed)};
        std::lock_guard hold(lock);
        if (!queue)
            return shutDown;
        bool supported = false;
        for (const Size &candidate : sizes)
            supported |= candidate.width == wanted.width && candidate.height == wanted.height;
        if (!supported)
            return MF_E_INVALIDMEDIATYPE;
        size = wanted;
        if (state == 0 && !frames.open())
            return E_OUTOFMEMORY;
        state = 2;
        SetEvent(wake.value);
        return queue->QueueEventParamVar(MEStreamStarted, GUID_NULL, S_OK, nullptr);
    }
    HRESULT halt() {
        std::lock_guard hold(lock);
        if (!queue)
            return shutDown;
        if (state == 0)
            return S_OK;
        state = 0;
        requests.clear();
        frames.close();
        return queue->QueueEventParamVar(MEStreamStopped, GUID_NULL, S_OK, nullptr);
    }
    void shutdown() {
        {
            std::lock_guard hold(lock);
            ending = true;
            owner = nullptr;
            state = 0;
            requests.clear();
        }
        if (thread.value) {
            SetEvent(wake.value);
            WaitForSingleObject(thread.value, INFINITE);
            thread.close();
        }
        frames.close();
        std::lock_guard hold(lock);
        if (queue)
            queue->Shutdown();
        queue.Reset();
    }
    HRESULT STDMETHODCALLTYPE GetMediaSource(IMFMediaSource **out) override {
        std::lock_guard hold(lock);
        if (!owner)
            return shutDown;
        *out = owner;
        owner->AddRef();
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetStreamDescriptor(IMFStreamDescriptor **out) override {
        std::lock_guard hold(lock);
        if (!queue)
            return shutDown;
        return descriptor.CopyTo(out);
    }
    HRESULT STDMETHODCALLTYPE RequestSample(IUnknown *token) override {
        std::lock_guard hold(lock);
        if (!queue)
            return shutDown;
        if (state != 2)
            return MF_E_INVALIDREQUEST;
        // A client that never collects samples must not grow the service.
        if (requests.size() >= 64)
            return MF_E_NOTACCEPTING;
        try {
            requests.emplace_back(token);
        } catch (...) {
            return E_OUTOFMEMORY;
        }
        SetEvent(wake.value);
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE SetStreamState(int wanted) override {
        if (wanted == 0)
            return halt();
        if (wanted == 1) {
            std::lock_guard hold(lock);
            if (state != 2)
                return badTransition;
            state = 1;
            return S_OK;
        }
        ComPtr<IMFMediaTypeHandler> handler;
        ComPtr<IMFMediaType> type;
        VCAM_TRY(descriptor->GetMediaTypeHandler(handler.GetAddressOf()));
        VCAM_TRY(handler->GetCurrentMediaType(type.GetAddressOf()));
        return start(type.Get());
    }
    HRESULT STDMETHODCALLTYPE GetStreamState(int *out) override {
        std::lock_guard hold(lock);
        *out = state;
        return S_OK;
    }
};

class Source final : public Counted,
                     public MediaSourceEx,
                     public ServiceProvider,
                     public KsControl,
                     public AllocatorControl {
    std::mutex lock;
    ComPtr<IMFMediaEventQueue> queue;
    ComPtr<IMFAttributes> attributes, streamAttributes;
    ComPtr<IMFPresentationDescriptor> presentation;
    ComPtr<Stream> stream;
    bool started{}, announced{};

    ~Source() override { close(); }
    void close() {
        ComPtr<Stream> ending;
        {
            std::lock_guard hold(lock);
            if (queue)
                queue->Shutdown();
            queue.Reset();
            ending.Swap(stream);
        }
        if (ending)
            ending->shutdown();
    }

public:
    VCAM_REFERENCES
    VCAM_EVENTS(lock, queue)
    HRESULT initialize(IMFAttributes *given) {
        VCAM_TRY(MFCreateEventQueue(queue.GetAddressOf()));
        VCAM_TRY(MFCreateAttributes(attributes.GetAddressOf(), 4));
        if (given)
            VCAM_TRY(given->CopyAllItems(attributes.Get()));
        VCAM_TRY(MFCreateAttributes(streamAttributes.GetAddressOf(), 4));
        VCAM_TRY(describe(streamAttributes.Get()));
        stream = adopt(new (std::nothrow) Stream(this));
        if (!stream)
            return E_OUTOFMEMORY;
        VCAM_TRY(stream->initialize());
        IMFStreamDescriptor *list[]{stream->details()};
        VCAM_TRY(MFCreatePresentationDescriptor(1, list, presentation.GetAddressOf()));
        return presentation->SelectStream(0);
    }
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id, void **out) override {
        if (!out)
            return E_POINTER;
        *out = nullptr;
        if (IsEqualGUID(id, IID_IUnknown) || IsEqualGUID(id, IID_IMFMediaEventGenerator) ||
            IsEqualGUID(id, IID_IMFMediaSource) || IsEqualGUID(id, sourceExId))
            *out = static_cast<MediaSourceEx *>(this);
        else if (IsEqualGUID(id, serviceId))
            *out = static_cast<ServiceProvider *>(this);
        else if (IsEqualGUID(id, ksControlId))
            *out = static_cast<KsControl *>(this);
        else if (IsEqualGUID(id, allocatorId))
            *out = static_cast<AllocatorControl *>(this);
        else
            return E_NOINTERFACE;
        retain();
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetCharacteristics(DWORD *out) override {
        std::lock_guard hold(lock);
        *out = MFMEDIASOURCE_IS_LIVE;
        return queue ? S_OK : shutDown;
    }
    HRESULT STDMETHODCALLTYPE
    CreatePresentationDescriptor(IMFPresentationDescriptor **out) override {
        std::lock_guard hold(lock);
        return queue ? presentation->Clone(out) : shutDown;
    }
    HRESULT STDMETHODCALLTYPE Start(IMFPresentationDescriptor *wanted, const GUID *format,
                                    const PROPVARIANT *position) override {
        if (!wanted || !position)
            return E_INVALIDARG;
        if (format && !IsEqualGUID(*format, GUID_NULL))
            return MF_E_UNSUPPORTED_TIME_FORMAT;
        DWORD count{};
        BOOL selected{};
        ComPtr<IMFStreamDescriptor> description;
        VCAM_TRY(wanted->GetStreamDescriptorCount(&count));
        if (count != 1)
            return E_INVALIDARG;
        VCAM_TRY(wanted->GetStreamDescriptorByIndex(0, &selected, description.GetAddressOf()));
        ComPtr<Stream> target;
        {
            std::lock_guard hold(lock);
            if (!queue)
                return shutDown;
            target = stream;
        }
        PROPVARIANT now{};
        now.vt = VT_I8;
        now.hVal.QuadPart = MFGetSystemTime();
        if (selected) {
            ComPtr<IMFMediaTypeHandler> handler;
            ComPtr<IMFMediaType> type;
            VCAM_TRY(description->GetMediaTypeHandler(handler.GetAddressOf()));
            VCAM_TRY(handler->GetCurrentMediaType(type.GetAddressOf()));
            {
                std::lock_guard hold(lock);
                if (!queue)
                    return shutDown;
                VCAM_TRY(queue->QueueEventParamUnk(announced ? MEUpdatedStream : MENewStream,
                                                   GUID_NULL, S_OK,
                                                   static_cast<MediaStream2 *>(target.Get())));
                announced = true;
            }
            VCAM_TRY(target->start(type.Get()));
        } else
            VCAM_TRY(target->halt());
        std::lock_guard hold(lock);
        if (!queue)
            return shutDown;
        started = true;
        return queue->QueueEventParamVar(MESourceStarted, GUID_NULL, S_OK, &now);
    }
    HRESULT STDMETHODCALLTYPE Stop() override {
        ComPtr<Stream> target;
        {
            std::lock_guard hold(lock);
            if (!queue)
                return shutDown;
            target = stream;
        }
        VCAM_TRY(target->halt());
        std::lock_guard hold(lock);
        if (!queue)
            return shutDown;
        started = false;
        return queue->QueueEventParamVar(MESourceStopped, GUID_NULL, S_OK, nullptr);
    }
    HRESULT STDMETHODCALLTYPE Pause() override { return badTransition; }
    HRESULT STDMETHODCALLTYPE Shutdown() override {
        {
            std::lock_guard hold(lock);
            if (!queue)
                return shutDown;
        }
        close();
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetSourceAttributes(IMFAttributes **out) override {
        std::lock_guard hold(lock);
        return queue ? attributes.CopyTo(out) : shutDown;
    }
    HRESULT STDMETHODCALLTYPE GetStreamAttributes(DWORD id, IMFAttributes **out) override {
        std::lock_guard hold(lock);
        if (id)
            return MF_E_INVALIDSTREAMNUMBER;
        return queue ? streamAttributes.CopyTo(out) : shutDown;
    }
    // Frames arrive in system memory, so no GPU is needed here.
    HRESULT STDMETHODCALLTYPE SetD3DManager(IUnknown *) override { return S_OK; }
    HRESULT STDMETHODCALLTYPE GetService(REFGUID, REFIID, void **out) override {
        *out = nullptr;
        return MF_E_UNSUPPORTED_SERVICE;
    }
    HRESULT STDMETHODCALLTYPE KsProperty(void *, ULONG, void *, ULONG, ULONG *) override {
        return HRESULT_FROM_WIN32(ERROR_SET_NOT_FOUND);
    }
    HRESULT STDMETHODCALLTYPE KsMethod(void *, ULONG, void *, ULONG, ULONG *) override {
        return HRESULT_FROM_WIN32(ERROR_SET_NOT_FOUND);
    }
    HRESULT STDMETHODCALLTYPE KsEvent(void *, ULONG, void *, ULONG, ULONG *) override {
        return HRESULT_FROM_WIN32(ERROR_SET_NOT_FOUND);
    }
    HRESULT STDMETHODCALLTYPE SetDefaultAllocator(DWORD, IUnknown *) override { return S_OK; }
    HRESULT STDMETHODCALLTYPE GetAllocatorUsage(DWORD id, DWORD *input, int *usage) override {
        if (id)
            return MF_E_INVALIDSTREAMNUMBER;
        *input = 0;
        *usage = 1; // Uses its own allocator.
        return S_OK;
    }
};
} // namespace vcam
