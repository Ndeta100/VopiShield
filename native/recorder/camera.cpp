#include "camera.hpp"
#include "../camera/interfaces.hpp"
#include "frame_pipe.hpp"

struct CameraOutput::State {
    FramePipe pipe;
    vcam::ComPtr<vcam::VirtualCamera> device;
    bool media{};

    ~State() {
        if (device) {
            device->Stop();
            device->Remove();
            device->Shutdown();
            device.Reset();
        }
        if (media)
            MFShutdown();
    }
};

static void check(HRESULT status) {
    if (FAILED(status))
        throw status;
}

CameraOutput::CameraOutput() : state(std::make_unique<State>()) {}
CameraOutput::~CameraOutput() = default;

void CameraOutput::write(const std::uint32_t *bgra, unsigned width, unsigned height) {
    state->pipe.publish(bgra, width, height);
}

void CameraOutput::start() {
    state->pipe.start();
    const HMODULE module =
        LoadLibraryExW(L"mfsensorgroup.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    const auto symbol = module ? GetProcAddress(module, "MFCreateVirtualCamera") : nullptr;
    if (!symbol)
        throw static_cast<HRESULT>(E_NOINTERFACE);
    vcam::CreateVirtualCamera create{};
    static_assert(sizeof create == sizeof symbol);
    std::memcpy(&create, &symbol, sizeof create);
    check(MFStartup(MF_VERSION, MFSTARTUP_LITE));
    state->media = true;
    // A software camera, for this session and this user only.
    check(create(0, 0, 0, camera::friendlyName, camera::classText, nullptr, 0,
                 state->device.GetAddressOf()));
    check(state->device->Start(nullptr));
}
