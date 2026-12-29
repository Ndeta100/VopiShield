#pragma once
#include "audio.hpp"
#include <algorithm>

// Core Audio playback, declared where MinGW lacks the constants.
namespace playback {
constexpr GUID enumeratorClass{
    0xbcde0395, 0xe52f, 0x467c, {0x8e, 0x3d, 0xc4, 0x57, 0x92, 0x91, 0x69, 0x2e}};
constexpr GUID enumeratorId{
    0xa95664d2, 0x9614, 0x4f35, {0xa7, 0x46, 0xde, 0x8d, 0xb6, 0x36, 0x17, 0xe6}};
constexpr GUID renderId{
    0xf294acfc, 0x3146, 0x4483, {0xa7, 0xbf, 0xad, 0xdc, 0xa7, 0xc2, 0x60, 0xe2}};
constexpr PROPERTYKEY friendlyName{
    {0xa45c254e, 0xdf1c, 0x4efd, {0x80, 0x20, 0x67, 0xd1, 0x46, 0xa8, 0x50, 0xe0}}, 14};
constexpr DWORD convert = 0x80000000 | 0x08000000; // Let Windows resample.

inline wgc::ComPtr<IMMDeviceEnumerator> devices() {
    wgc::ComPtr<IMMDeviceEnumerator> result;
    wgc::check(CoCreateInstance(enumeratorClass, nullptr, CLSCTX_ALL, enumeratorId,
                                reinterpret_cast<void **>(result.GetAddressOf())));
    return result;
}
inline std::wstring identify(IMMDevice *device) {
    LPWSTR id{};
    wgc::check(device->GetId(&id));
    const std::wstring result = id;
    CoTaskMemFree(id);
    return result;
}
inline std::string utf8(const std::wstring &text) {
    const int size = WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()),
                                         nullptr, 0, nullptr, nullptr);
    std::string result(static_cast<std::size_t>(size), '\0');
    WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), result.data(), size,
                        nullptr, nullptr);
    return result;
}
// Prints "id<tab>name" per line. Leaves out the default device: the app is
// already heard there, so playing it again would only double it.
inline void list() {
    const auto all = devices();
    std::wstring usual;
    wgc::ComPtr<IMMDevice> standard;
    if (SUCCEEDED(all->GetDefaultAudioEndpoint(eRender, eConsole, standard.GetAddressOf())))
        usual = identify(standard.Get());
    wgc::ComPtr<IMMDeviceCollection> active;
    wgc::check(all->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, active.GetAddressOf()));
    UINT count{};
    wgc::check(active->GetCount(&count));
    for (UINT i = 0; i < count; ++i) {
        wgc::ComPtr<IMMDevice> device;
        wgc::ComPtr<IPropertyStore> properties;
        wgc::check(active->Item(i, device.GetAddressOf()));
        const auto id = identify(device.Get());
        PROPVARIANT value{};
        if (id == usual ||
            FAILED(device->OpenPropertyStore(STGM_READ, properties.GetAddressOf())) ||
            FAILED(properties->GetValue(friendlyName, &value)))
            continue;
        if (value.vt == VT_LPWSTR)
            std::printf("%s\t%s\n", utf8(id).c_str(), utf8(value.pwszVal).c_str());
        PropVariantClear(&value);
    }
}
} // namespace playback

// Plays the selected app's approved sound on a second device, such as a
// virtual cable that a meeting app uses as its microphone.
class SoundOutput {
    AppAudio source;
    Samples samples;
    wgc::ComPtr<IAudioClient> client;
    wgc::ComPtr<IAudioRenderClient> render;
    UINT32 capacity{};

public:
    ~SoundOutput() {
        if (client)
            client->Stop();
    }
    void start(HWND window, const std::wstring &id) {
        wgc::ComPtr<IMMDevice> device;
        wgc::check(playback::devices()->GetDevice(id.c_str(), device.GetAddressOf()));
        wgc::check(device->Activate(loopback::clientId, CLSCTX_ALL, nullptr,
                                    reinterpret_cast<void **>(client.GetAddressOf())));
        const WAVEFORMATEX format = waveFormat();
        wgc::check(client->Initialize(AUDCLNT_SHAREMODE_SHARED, playback::convert, 2000000, 0,
                                      &format, nullptr));
        wgc::check(client->GetBufferSize(&capacity));
        wgc::check(client->GetService(playback::renderId,
                                      reinterpret_cast<void **>(render.GetAddressOf())));
        source.start(window);
        wgc::check(client->Start());
    }
    void write(unsigned count, bool approved) {
        source.poll(samples);
        const auto block = samples.take(count, approved);
        UINT32 queued{};
        // Fails when the device is unplugged, which ends this output.
        wgc::check(client->GetCurrentPadding(&queued));
        // Skip a block rather than build up delay when the device runs slow.
        if (queued > capacity / 2 || count > capacity - queued)
            return;
        BYTE *data{};
        wgc::check(render->GetBuffer(count, &data));
        std::memcpy(data, block.data(), block.size() * sizeof(Samples::Frame));
        wgc::check(render->ReleaseBuffer(count, 0));
    }
};
