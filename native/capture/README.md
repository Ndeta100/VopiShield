# Windows Graphics Capture

VopiCapture.node runs on a worker thread in the Electron main process. It accepts a window selected from the main process list. It never requests a monitor, display stream or whole-desktop fallback. The renderer cannot supply an arbitrary HWND through the selection API.

## Frame lifetime

1. C++ binds the window and checks process and thread identity, visibility and minimization. A free-threaded Windows Graphics Capture pool supplies BGRA frames. Content-size or format changes invalidate the capture.
2. Copy the frame to a private D3D11 texture. Clear a second private texture to opaque black and copy only unmasked regions into it. Copy this masked texture to a free preview slot. Wait for the GPU event query before returning a handle. Close the Windows capture frame after copying.
3. The worker passes dimensions, a mask revision, a slot number and an NT handle to Electron main in the same process. Main imports the handle and transfers the texture to a sandboxed preload. Preview and output have separate pools of three slots each, with one request at a time per path. The worker reuses a slot after Electron releases all references.
4. Preload draws into an inert template fragment outside the displayed page. Preload accepts only the active capture ID and mask revision. The canvas compositor reapplies the same black rectangles. Only the composited preview is displayed. The recording path requests a separate texture after [guard](../engine/README.md) approval.
5. On disconnect, invalidate the receiver ID, clear the receiver canvas and close capture. Ignore late textures from the previous source. The display and recording are covered on source loss. Review masks after choosing a replacement.

## Mask edits

The main process validates up to 64 rectangles and encodes a little-endian 32-bit revision followed by 32-bit left, top, right and bottom bounds. C++ checks the packet and revision, removes preview letterboxing, rounds outwards and pads each interior edge by one source pixel. It subtracts the rectangles from the full source area once per edit. The native mask target starts black. Only the resulting disjoint boxes are copied from the private texture. No source pixels are read back to CPU memory by the mask code.

The private texture allows changes even if the source is stationary. During an edit the preview is covered and recording stays disabled until preload accepts a frame matching the new revision. A failed edit or a 2.5-second acknowledgement timeout disconnects the source. Initial preview and removing all masks intentionally show the whole selected window.

## Protected GPU output

The local recorder consumes a fixed 1280 × 720 SDR BGRA texture. The preview uses slots 0–2 at source resolution. Output uses slots 3–5. The [D3D11 output pass](output.hpp) compiles its bundled HLSL during initialization. It clears the output to opaque black, fits the source without cropping and samples only the private masked texture. It never binds the raw capture or preview canvas. An event query confirms GPU completion before handoff.

Electron main binds a recording session to one capture instance. After a successful frame check it sends the worker a single-use request with the session, sequence and mask revision. The worker asks the addon for operation 5. It checks the revision and polls capture even when preview delivery is paused. A static source may reuse the latest masked frame. If no output slot is available the request fails closed.

Main forwards the protected texture identifier to the [native recorder](../recorder/README.md) through a private pipe. The worker holds each slot until the recorder acknowledges it. Preview slots stay separate. Private review keeps the recorder covered until manual approval.

This is an internal feed for the standalone recorder. The native addon runs on a worker in the Electron main process. It does not expose a system camera or public handles. The synthetic practice slide remains canvas-only.

## Boundaries

The target is Windows 11 x64, SDR, hardware D3D11 and a compatible Electron GPU adapter. Sources are bounded to 8192 pixels per side and 16,777,216 pixels total. The worker polls about 30 times per second. A static window may have no new frames. A successful poll heartbeat measures worker responsiveness only. A 6-second startup deadline and 1.25-second health timeout are separate from the 250 ms recording guard.

The renderer receives window textures with the current manual masks applied. Sensitive content outside those areas remains visible. Protected output for other hosts is future work. Do not share the VopiShield window as a substitute for protected output.

## Build and verification

Run npm ci and npm run build:native from the root with Visual Studio C++ Build Tools, CMake and the Windows SDK installed. The build uses the pinned node-api-headers development dependency. For a Linux to Windows MinGW-w64 cross-build after installing the headers, use

```sh
mkdir -p build
x86_64-w64-mingw32-g++-posix -Inode_modules/node-api-headers/include -std=c++20 -Wall -Wextra -Werror -O2 -static -shared -s native/capture/addon.cpp -o build/VopiCapture.node -ld3d11 -ldxgi -lruntimeobject -luser32 -ld3dcompiler_47 -lole32
x86_64-w64-mingw32-g++-posix -D_WIN32_WINNT=0x0A00 -std=c++20 -Wall -Wextra -Werror -O2 -static -s native/capture/masks.test.cpp -o build/MaskGeometryTest.exe
```

On Windows run npm test, npm run build and npm run smoke. The tests use generated content. Test real games, fullscreen transitions, HDR and hybrid GPU systems separately.

## References

- [Microsoft window capture interop](https://learn.microsoft.com/en-us/windows/win32/api/windows.graphics.capture.interop/nf-windows-graphics-capture-interop-igraphicscaptureiteminterop-createforwindow)
- [Electron shared texture API](https://www.electronjs.org/docs/latest/api/shared-texture)
