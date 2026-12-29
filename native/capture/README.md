# Windows Graphics Capture

VopiCapture.node runs on a worker thread in the Electron main process. It accepts a window selected from the main process list. It never requests a monitor, display stream or whole-desktop fallback. The renderer cannot supply an arbitrary HWND through the selection API.

## Frame lifetime

1. C++ binds the window and checks process and thread identity, visibility and minimization. A free-threaded Windows Graphics Capture pool supplies BGRA frames. A new size or minimizing drops every picture and shows only the cover. Capture starts again once the size has been the same for 150 ms. Format changes invalidate the capture. Main is told about a new size before it receives a picture of it, and withdraws the approval when the user has drawn areas.
2. Copy the frame to a private D3D11 texture. Clear a second private texture to opaque black and copy only unmasked regions into it. Copy this masked texture to a free preview slot. Wait for the GPU event query before returning a handle. Close the Windows capture frame after copying.
3. The worker passes dimensions, a mask revision, a slot number and an NT handle to Electron main in the same process. Main imports the handle and transfers the texture to a sandboxed preload. Preview and output have separate pools of three slots each, with one request at a time per path. The worker reuses a slot after Electron releases all references.
4. Preload draws into an inert template fragment outside the displayed page. Preload accepts only the active capture ID and mask revision. The canvas compositor reapplies the same black rectangles. Only the composited preview is displayed. The recording path requests a separate texture after [guard](../guard/README.md) approval.
5. On disconnect, invalidate the receiver ID, clear the receiver canvas and close capture. Ignore late textures from the previous source. The display and recording are covered on source loss. Review masks after choosing a replacement.

## Mask edits

The main process validates up to 64 rectangles and encodes a little-endian 32-bit revision followed by 32-bit left, top, right and bottom bounds. C++ checks the packet and revision, removes preview letterboxing, rounds outwards and pads each interior edge by one source pixel. It subtracts the rectangles from the full source area once per edit. The native mask target starts black. Only the resulting disjoint boxes are copied from the private texture. No source pixels are read back to CPU memory by the mask code. With automatic hiding, a gray copy is read back for [text detection](../detect/README.md) and never leaves the process.

The private texture allows changes even if the source is stationary. During an edit the preview is covered and recording stays disabled until preload accepts a frame matching the new revision. A failed edit or a 2.5-second acknowledgement timeout disconnects the source. Initial preview and removing all masks intentionally show the whole selected window.

## Browser pages

With **Hide tabs**, only the page of a browser is copied. [page.hpp](page.hpp) finds it on a thread of its own: through the child window of the page in Chrome and its relatives, and through UI Automation in Edge and Firefox. It looks through the frame of the browser but never into the page, whose elements can be many.

- A picture is shown only after a measurement that started after it arrived.
- [page_area.hpp](page_area.hpp) shows a part once it has belonged to the page for 500 ms, and hides it again at once. Toolbars that appear are therefore never visible.
- While a page loads, the last place is kept for up to 1.5 s with room for a new toolbar. After that, or if the browser does not answer, everything is covered.
- Firefox draws its address suggestions over the page. They are measured and covered too.

## Look of covers

Covers are one color, or frosted. [frost.hpp](frost.hpp) reads the picture after the covered parts were removed, averages the visible colors around them and adds a made-up pattern. Blurring the text itself could be undone.

## Protected GPU output

Each output consumes an SDR BGRA texture of its own size, up to 4096 × 4096. The preview uses slots 0–3 at source resolution. Output uses slots 4–7. A window that fits is copied pixel for pixel. A larger one is averaged over the area of each output pixel, because a single sample would break up small text. The [D3D11 output pass](output.hpp) compiles its bundled HLSL during initialization. It clears the output to opaque black, fits the source without cropping and samples only the private masked texture. It never binds the raw capture or preview canvas. An event query confirms GPU completion before handoff.

Electron main binds a recording session to one capture instance. After a successful frame check it sends the worker a single-use request with the session, sequence and mask revision. The worker asks the addon for operation 5. It checks the revision and polls capture even when preview delivery is paused. A static source may reuse the latest masked frame. If no output slot is available the request fails closed.

Main forwards the protected texture identifier to the [native recorder](../recorder/README.md) through a private pipe. The worker holds each slot until the recorder acknowledges it. Preview slots stay separate. Private review keeps the recorder covered until manual approval.

This is an internal feed for the standalone recorder. The native addon runs on a worker in the Electron main process. It does not expose a system camera or public handles. The synthetic practice slide remains canvas-only.

## Boundaries

The target is Windows 11 x64, SDR, hardware D3D11 and a compatible Electron GPU adapter. Sources are bounded to 8192 pixels per side and 16,777,216 pixels total. The worker polls about 30 times per second. A static window may have no new frames. A successful poll heartbeat measures worker responsiveness only. A 6-second startup deadline and 1.25-second health timeout are separate from the 250 ms recording guard.

The renderer receives window textures with manual masks and automatic covers applied. Sensitive content outside both remains visible. Protected output for other hosts is future work. Do not share the VopiShield window as a substitute for protected output.

## Build and verification

Run npm ci and npm run build:native from the root with Visual Studio C++ Build Tools, CMake and the Windows SDK installed. The build uses the pinned node-api-headers development dependency. For a Linux to Windows MinGW-w64 cross-build after installing the headers, use

```sh
cd native
cmake --preset mingw && cmake --build --preset mingw && cmake --install ../build/cmake-mingw --prefix ../build
```

On Windows run npm test, npm run build and npm run smoke. The tests use generated content. Test real games, fullscreen transitions, HDR and hybrid GPU systems separately.

## References

- [Microsoft window capture interop](https://learn.microsoft.com/en-us/windows/win32/api/windows.graphics.capture.interop/nf-windows-graphics-capture-interop-igraphicscaptureiteminterop-createforwindow)
- [Electron shared texture API](https://www.electronjs.org/docs/latest/api/shared-texture)
