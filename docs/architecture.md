# Planned native architecture and failure handling

The standalone alpha uses the [native admission guard](../native/guard/README.md) with [Windows Graphics Capture](../native/capture/README.md), native D3D11 masking, a [dedicated GPU recording output](../native/capture/output.hpp) and a [native recorder](../native/recorder/README.md) with local cover and FFmpeg encoding. The local renderer receives the selected window with the current fixed masks applied. With no masks it sees the whole selected window. The recorder receives its own approved output frames. The remaining sections describe the target design for independent receivers.

## Outputs

Each output (file, live window, camera, sound) is its own recorder process with its own clock, 250 ms watchdog and cover. [StudioSession](../src/main/studio-session.ts) holds the single approval they share. The [frame broker](../src/main/recording/frame-broker.ts) gives requests that arrive together the same texture, so more outputs do not mean more rendering.

- A cover, a timeout in any output or a lost source covers all of them.
- After a timeout alone, output continues by itself: the window and masks are the ones already approved. The shield, a lost window and repeated stalls always wait for the user.
- A mask edit does not withdraw the approval. Every rendered frame carries the mask revision, and frames with older masks are dropped.
- A lost window ends a file recording. The live window and camera stay covered until another window is approved.
- An output that starts next to an approved one joins it. One that starts during a cover stays covered.
- Stopping or losing one output leaves the others running.

The [camera](../native/camera/README.md) adds a component that Windows loads into its camera service. It has a cover of its own, so it does not depend on the recorder being alive. See the [decision](decisions/0002-virtual-camera.md).

## Control path

The React dashboard runs inside an isolated Electron renderer with a strict content security policy. A narrow preload bridge sends typed actions to Electron main. Main validates the sender and payload, then talks to the native engine and recorder over private child process pipes. Keep the renderer sandboxed with Node integration disabled. The engine owns the global shortcut so it can cover output while the UI is unresponsive.

## Frame path

1. Windows Graphics Capture acquires a selected window. Check its process identity, window lifetime and dimensions. Never substitute desktop capture.
2. Keep raw surfaces private to the C++ engine. Use Direct3D 11 to composite approved content onto a cleared target. Apply opaque masks before exporting. Offer blur only as a cosmetic effect.
3. Publish only completed protected textures. Prototype a bounded set of shared GPU resources with explicit synchronization. Check adapter compatibility and reject unsupported connections.
4. Give each receiver a local cover, independent timer and frame validation. Discard invalid, late and previous-session frames. Never repeat a stale texture indefinitely.
5. Keep preview separate from delivery. While covered, allow a candidate preview only on the local dashboard. Use reduced-resolution previews and keep full-rate frames out of JavaScript.

## Output rules

Start covered. Bind preview confirmation to a new session whenever the source, masks, geometry or connection changes. Cover immediately on a shield command or known invalidation. Invalidate the current session, clear queued frames and require preview again. A missing frame deadline also covers. Reconnection alone cannot resume output.

A receiver must enforce these rules even if the engine vanishes. An engine cannot retract frames already sent to a studio. Measure downstream buffering and document residual exposure. A frozen host may be unable to draw a cover at all.

## Performance experiments

Begin with SDR at 1920 × 1080 and 30 fps. Then test 60 fps, multiple monitors, mixed scaling, hybrid GPUs and HDR. Compare game frame times, encoder drops, added video latency, GPU load, CPU load and memory with the dashboard open and minimized. Record measured values before setting public performance targets.
