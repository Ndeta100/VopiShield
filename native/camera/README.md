# VopiShield Camera

Two programs, both without other dependencies.

- **VopiCamera.dll** is a Media Foundation source that Windows loads into its camera service. It offers 1920 × 1080 and 1280 × 720 NV12 at 30 fps.
- **VopiCameraSetup.exe** installs and removes that library. The library is embedded in it, so the administrator prompt covers exactly what gets installed.

## Frames

1. `VopiRecorder` with the codec `camera` creates the pipe, publishes the cover and asks Windows to add the camera. See [camera.cpp](../recorder/camera.cpp) and [frame_pipe.hpp](../recorder/frame_pipe.hpp).
2. When an app opens the camera, [FrameReceiver](receiver.hpp) connects to the pipe. A frame is a 16-byte header and NV12 pixels. A cover is a header only. The format is in [camera_protocol.hpp](../common/camera_protocol.hpp).
3. The source answers each request with the latest frame, scaled if needed. It draws its own cover if that frame is older than 250 ms, if the pipe closes or if a header is invalid.

This code runs inside a Windows service. Never trust a size from the pipe, block without a limit or let an exception escape.

## Setup

| Command                                | Effect                                                    |
| -------------------------------------- | --------------------------------------------------------- |
| `VopiCameraSetup status`               | Exits with 0 ready, 10 missing, 11 outdated, 12 not supported |
| `VopiCameraSetup request-install`      | Asks for approval, then installs or updates               |
| `VopiCameraSetup request-uninstall`    | Asks for approval, then removes everything                |

Files go to `Program Files\VopiShield Camera`. Each version has its own file name, so an update never touches a library in use. Windows deletes one that is still loaded at the next restart.

## Tests

`CameraTest` loads the real library without installing it and checks the cover, live frames, scaling, a stalled and a missing recorder, invalid data and leaks. `npm run smoke` also opens the installed camera like a video app does. It skips that step when the camera is not installed.
