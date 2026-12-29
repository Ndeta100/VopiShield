#pragma once
#include <cstdint>
#include <memory>

// "VopiShield Camera" for this user. Windows removes it when this process
// ends, even after a crash. VopiCameraSetup must have registered the source.
//
// Media Foundation stays out of this header: its headers clash with the
// Direct3D and AMF ones on some toolchains.
class CameraOutput {
    struct State;
    std::unique_ptr<State> state;

public:
    CameraOutput();
    ~CameraOutput();
    // Null pixels show the cover.
    void write(const std::uint32_t *bgra, unsigned width, unsigned height);
    // Throws an HRESULT. Call write() first, so that apps start on the cover.
    void start();
};
