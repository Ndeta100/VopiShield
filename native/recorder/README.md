# Native window recorder

VopiRecorder.exe runs once per recording. It starts with an opaque dark frame and uses a monotonic 30 Hz clock. Only the demo slide uses MediaRecorder.

## Frame flow

1. Electron main starts the recorder with the installed FFmpeg executable and a new destination path. The recorder opens the file exclusively and starts FFmpeg over a local pipe.
2. Main sends A with a new session after explicit approval and forwards H heartbeats from the interface. The recorder sends one REQUEST at a time with the session and sequence.
3. Main checks the guard, source and mask revision. The capture worker polls Windows Graphics Capture independently of preview delivery and renders the masked texture at the size this output asked for. Main sends V with the ticket and random texture identifier.
4. The recorder opens the shared D3D11 texture for reading, validates its dimensions and format and copies it into a private GPU texture or a CPU staging texture depending on the selected encoder. RELEASE returns the slot to the producer. The selected path produces silent video.
5. Z 1 pauses the file and Z 2 continues it. Requests go on meanwhile, so the approval stays valid and nothing old is shown afterwards.
6. C revokes video. S ends recording and finalizes the file. The recorder can repeat the last approved image briefly while waiting. A missing heartbeat or overdue frame triggers a local cover at the 250 ms watchdog threshold. Late replies cannot resume video. A fresh approved session is required. FAULT carries a reason, which main writes to the log.

## GPU direct on AMD

The direct route uses the system AMD AMF runtime and the same D3D11 device for protected input and encoding. The recorder makes a private GPU snapshot and waits for a D3D11 event before releasing the shared producer slot. This allows bounded repeats while waiting for the next ticket. A separate GPU texture supplies the dark cover.

The D3D11 video processor converts the selected texture from BGRA to NV12. Each submission has its own output texture wrapped as an AMF DX11 surface. AMF encodes H.264 asynchronously. FFmpeg receives compressed packets through the pipe and muxes them into MP4 with stream copy. The direct route allocates no CPU frame buffers or staging textures. It still uses GPU copies, CPU control messages and compressed packet transfers. At 720p30 this removes 110,592,000 raw BGRA bytes per second from the recorder pipe.

The recorder drains AMF before finalizing and requires a packet per submitted frame. Failure during encoding stops the recording. The fallback paths retain CPU readback.

The [AMF headers](../third_party/amf/core/Factory.h) are a subset of [AMD AMF v1.4.35](https://github.com/GPUOpen-LibrariesAndSDKs/AMF/tree/v1.4.35/amf/public/include) with the original notices. No AMD driver DLL is bundled.

## Encoder selection

Before opening a new MP4, Electron runs the recorder in probe mode with five generated black frames and a null output. Each probe has 3.5 seconds. The first successful H.264 encoder wins in this order.

1. AMD AMF · GPU direct
2. NVIDIA NVENC
3. AMD AMF through FFmpeg
4. Intel Quick Sync
5. CPU x264

The probe and recording use the same FFmpeg options. MP4 uses fragments for pipe output and no B frames. The bitrate follows the picture size, see [video-plan.ts](../../src/shared/video-plan.ts). Every path converts to BT.709. WebM skips probing and uses libvpx VP8. If all MP4 probes fail, choose WebM. A failure during recording ends the session and can leave an incomplete file. VopiShield never switches encoders inside a file.

## Limits

Electron main still brokers approvals and runs the capture worker. The preview can disconnect during a long UI freeze, requiring source selection again. A static window may supply unchanged pixels. The watchdog checks delivery and liveness and cannot detect every frozen source. Scheduling, blocked writes, GPU stalls or encoder overload can delay cover. A crash or disk error can leave a partial recording. Test with synthetic material first.

## Build and verification

Run npm ci and npm run build:native on Windows from the project root. For a MinGW-w64 cross-build with an existing build directory use

```sh
cd native
cmake --preset mingw && cmake --build --preset mingw && cmake --install ../build/cmake-mingw --prefix ../build
```

On Windows run npm test, npm run build and npm run smoke. The direct test runs when the AMD probe passes and checks decoded frame count including the initial cover. The controller test blocks for 1.2 seconds and decodes the resulting frames. The desktop tests check changing window pixels during paused preview, masks, manual review, renderer freeze and guard loss. Check the FFmpeg binary and its distribution terms before shipping.
