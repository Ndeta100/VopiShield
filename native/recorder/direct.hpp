#pragma once
#include "receiver.hpp"
#include "encoder.hpp"
#include <core/Factory.h>
#include <components/VideoEncoderVCE.h>

// All uncompressed surfaces stay on the same D3D11 device. Only Annex B
// packets returned by the AVC encoder are written to the MP4 muxer.
class DirectEncoder {
    struct Library {
        HMODULE module = LoadLibraryExW(AMF_DLL_NAME, nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
        ~Library() {
            if (module)
                FreeLibrary(module);
        }
    } library;
    amf::AMFContextPtr context;
    amf::AMFComponentPtr component;
    wgc::ComPtr<ID3D11VideoDevice> device;
    wgc::ComPtr<ID3D11VideoContext> video;
    wgc::ComPtr<ID3D11VideoProcessorEnumerator> formats;
    wgc::ComPtr<ID3D11VideoProcessor> processor;
    wgc::ComPtr<ID3D11VideoProcessorInputView> picture, cover;
    Receiver &gpu;
    Encoder &mux;
    uint64_t sent{}, received{};

    static void require(AMF_RESULT result) {
        if (result != AMF_OK)
            throw std::runtime_error("AMF");
    }
    void input(ID3D11Texture2D *source, ID3D11VideoProcessorInputView **view) {
        D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC desc{};
        desc.ViewDimension = D3D11_VPIV_DIMENSION_TEXTURE2D;
        wgc::check(device->CreateVideoProcessorInputView(source, formats.Get(), &desc, view));
    }
    // Output is asynchronous. Keep backpressure bounded and require one
    // compressed packet for every submitted frame before reporting success.
    bool collect() {
        for (;;) {
            amf::AMFDataPtr data;
            auto result = component->QueryOutput(&data);
            if (result == AMF_EOF)
                return true;
            if (result == AMF_REPEAT)
                return false;
            require(result);
            if (!data)
                return false;
            amf::AMFBufferPtr packet(data);
            if (!packet || !packet->GetSize() || packet->GetSize() > MAXDWORD ||
                !packet->GetNative())
                throw std::runtime_error("packet");
            mux.write(packet->GetNative(), static_cast<DWORD>(packet->GetSize()));
            ++received;
        }
    }

public:
    DirectEncoder(Receiver &receiver, Encoder &sink) : gpu(receiver), mux(sink) {}
    ~DirectEncoder() {
        if (component)
            component->Terminate();
        if (context)
            context->Terminate();
    }
    void start() {
        if (!library.module)
            throw E_NOINTERFACE;
        auto symbol = GetProcAddress(library.module, AMF_INIT_FUNCTION_NAME);
        if (!symbol)
            throw E_NOINTERFACE;
        AMFInit_Fn init{};
        static_assert(sizeof(init) == sizeof(symbol));
        std::memcpy(&init, &symbol, sizeof(init));
        amf::AMFFactory *factory{};
        require(init(AMF_FULL_VERSION, &factory));
        require(factory->CreateContext(&context));
        require(context->InitDX11(gpu.device.Get()));
        require(factory->CreateComponent(context, AMFVideoEncoderVCE_AVC, &component));
        require(component->SetProperty(AMF_VIDEO_ENCODER_USAGE,
                                       amf_int64(AMF_VIDEO_ENCODER_USAGE_ULTRA_LOW_LATENCY)));
        require(component->SetProperty(AMF_VIDEO_ENCODER_FRAMESIZE,
                                       AMFConstructSize(gpu.width, gpu.height)));
        require(component->SetProperty(AMF_VIDEO_ENCODER_FRAMERATE,
                                       AMFConstructRate(gpu.config.fps, 1)));
        require(component->SetProperty(AMF_VIDEO_ENCODER_TARGET_BITRATE,
                                       amf_int64(gpu.config.mbps) * 1000000));
        // A still screen needs few bits. Spend the rest when it changes.
        require(component->SetProperty(
            AMF_VIDEO_ENCODER_RATE_CONTROL_METHOD,
            amf_int64(AMF_VIDEO_ENCODER_RATE_CONTROL_METHOD_PEAK_CONSTRAINED_VBR)));
        require(component->SetProperty(AMF_VIDEO_ENCODER_PEAK_BITRATE,
                                       amf_int64(gpu.config.mbps) * 2000000));
        require(component->SetProperty(AMF_VIDEO_ENCODER_VBV_BUFFER_SIZE,
                                       amf_int64(gpu.config.mbps) * 2000000));
        require(component->SetProperty(AMF_VIDEO_ENCODER_QUALITY_PRESET,
                                       amf_int64(AMF_VIDEO_ENCODER_QUALITY_PRESET_QUALITY)));
        // Older chips may lack these. They only improve the picture.
        component->SetProperty(AMF_VIDEO_ENCODER_PROFILE,
                               amf_int64(AMF_VIDEO_ENCODER_PROFILE_HIGH));
        component->SetProperty(AMF_VIDEO_ENCODER_MAX_QP, amf_int64(30));
        require(component->SetProperty(AMF_VIDEO_ENCODER_B_PIC_PATTERN, amf_int64(0)));
        require(
            component->SetProperty(AMF_VIDEO_ENCODER_IDR_PERIOD, amf_int64(gpu.config.fps * 2)));
        require(component->Init(amf::AMF_SURFACE_NV12, gpu.width, gpu.height));
        wgc::check(gpu.device.As(&device));
        wgc::check(gpu.context.As(&video));
        D3D11_VIDEO_PROCESSOR_CONTENT_DESC desc{};
        desc.InputFrameFormat = D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE;
        desc.InputFrameRate = desc.OutputFrameRate = {gpu.config.fps, 1};
        desc.InputWidth = desc.OutputWidth = gpu.width;
        desc.InputHeight = desc.OutputHeight = gpu.height;
        desc.Usage = D3D11_VIDEO_USAGE_PLAYBACK_NORMAL;
        wgc::check(device->CreateVideoProcessorEnumerator(&desc, formats.GetAddressOf()));
        wgc::check(device->CreateVideoProcessor(formats.Get(), 0, processor.GetAddressOf()));
        video->VideoProcessorSetStreamAutoProcessingMode(processor.Get(), 0, FALSE);
        // Drivers default to the colors of standard-definition TV. Players
        // expect BT.709, which is also what the stream says it contains.
        D3D11_VIDEO_PROCESSOR_COLOR_SPACE rgb{}, hd{};
        hd.YCbCr_Matrix = 1;
        hd.Nominal_Range = D3D11_VIDEO_PROCESSOR_NOMINAL_RANGE_16_235;
        video->VideoProcessorSetStreamColorSpace(processor.Get(), 0, &rgb);
        video->VideoProcessorSetOutputColorSpace(processor.Get(), &hd);
        input(gpu.snapshot.Get(), picture.GetAddressOf());
        input(gpu.shield.Get(), cover.GetAddressOf());
    }
    void write(bool valid) {
        // A separate NV12 surface per submission prevents overwriting frames
        // still in use by the asynchronous hardware encoder.
        D3D11_TEXTURE2D_DESC desc{};
        desc.Width = gpu.width;
        desc.Height = gpu.height;
        desc.Format = DXGI_FORMAT_NV12;
        desc.MipLevels = desc.ArraySize = desc.SampleDesc.Count = 1;
        desc.BindFlags = D3D11_BIND_RENDER_TARGET;
        wgc::ComPtr<ID3D11Texture2D> nv12;
        wgc::check(gpu.device->CreateTexture2D(&desc, nullptr, nv12.GetAddressOf()));
        D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC out{};
        out.ViewDimension = D3D11_VPOV_DIMENSION_TEXTURE2D;
        wgc::ComPtr<ID3D11VideoProcessorOutputView> target;
        wgc::check(device->CreateVideoProcessorOutputView(nv12.Get(), formats.Get(), &out,
                                                          target.GetAddressOf()));
        D3D11_VIDEO_PROCESSOR_STREAM stream{};
        stream.Enable = TRUE;
        stream.pInputSurface = valid ? picture.Get() : cover.Get();
        wgc::check(video->VideoProcessorBlt(processor.Get(), target.Get(), 0, 1, &stream));
        gpu.context->Flush();
        wgc::check(gpu.device->GetDeviceRemovedReason());
        amf::AMFSurfacePtr surface;
        require(context->CreateSurfaceFromDX11Native(nv12.Get(), &surface, nullptr));
        surface->SetPts(sent * 10000000 / gpu.config.fps);
        surface->SetDuration(10000000 / gpu.config.fps);
        if (sent % (gpu.config.fps * 2) == 0) {
            require(surface->SetProperty(AMF_VIDEO_ENCODER_INSERT_SPS, true));
            require(surface->SetProperty(AMF_VIDEO_ENCODER_INSERT_PPS, true));
        }
        collect();
        require(component->SubmitInput(surface));
        ++sent;
        collect();
        if (sent - received > 8)
            throw E_ABORT;
    }
    void finish() {
        require(component->Drain());
        auto start = GetTickCount64();
        while (!collect()) {
            if (GetTickCount64() - start > 2000)
                throw E_ABORT;
            Sleep(1);
        }
        if (!sent || received != sent)
            throw E_FAIL;
    }
};
