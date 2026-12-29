# VopiShield project plan

## Standalone alpha 0.1

- [x] Electron shell and React UI with practice slide and window capture.
- [x] Fixed opaque masks, emergency cover, review and manual resume.
- [x] Silent local WebM recording and Windows smoke test.
- [ ] Verify minimized operation, capture stalls, shortcut conflicts and long sessions across GPUs.
- [ ] Test standalone distribution and upgrade experience.
- [x] Add a virtual camera for meeting software.
- [x] Find and hide private text automatically, also while scrolling.
- [x] Measure how well private text is found, and publish the [score](detection.md).
- [x] Hide the tabs, address bar and bookmarks of a browser with one click.
- [x] Choose the color of hidden parts, or a frosted look.
- [x] Add an assistant that uses the user's own ChatGPT or Claude plan and can only add protection.
- [ ] Sign in with a real ChatGPT Plus or Pro account and install the extension in the Claude app. Both are tested against a stand-in only.
- [x] Pause and trim recordings, and keep recording when the window is resized or minimized.

Keep standalone recording usable without OBS or Vopicast. The milestones below describe the native engine and optional integrations.

Target a Windows 11 x64 prototype for one creator, one selected window and one local receiver. Each milestone has a demonstration that must pass before moving on. No release dates are committed.

## Before any public build

Ordered by risk. The first three block distribution.

1. [x] Choose a license: GPL-3.0-or-later, compatible with the bundled FFmpeg.
2. [ ] Sign the app and every native program, including the camera component. Unsigned recorders trigger SmartScreen and antivirus warnings.
3. [ ] Run the [verification plan](testing.md) on NVIDIA, Intel and hybrid GPUs. Only AMD has been tested.
4. [ ] Test the camera and the live window in each supported app and record the versions.
5. [ ] Offer saved mask layouts per app.

Done: virtual camera, live window, shared sound, several outputs at once, app sound with mute on cover, movable masks with keyboard support, renderer crash recovery, playback and deletion after recording, manual updates.

## M0 — Design and reference tests

- [x] Define the product, process boundaries and output rules.
- [x] Provide a runnable model for switching between cover and video.
- [x] Decide whether to distribute under an open-source or proprietary license.
- [ ] Record the Windows development machine, GPU and driver baseline.

## M1 — Prove safe output with synthetic video

- [ ] Build a C++ test producer, D3D11 texture transport and separate receiver with a local cover.
- [x] Implement session IDs, frame counters, a monotonic timeout and explicit resume.
- [x] Register an emergency shortcut outside the renderer. Report conflicts before arming.
- [x] Exercise native protocol rules and terminate the guard during a synthetic recording.
- [x] Verify window pixel delivery during paused preview and native cover during renderer and controller stalls.

**Exit test.** Kill the producer during playback. The receiver covers within the agreed timeout, discards pending frames and stays covered after restart until confirmed.

## Hardware video encoding

- [x] Probe H.264 encoders and fall back to x264 before starting MP4 recording.
- [x] Decode AMD AMF recordings and verify masks, private review and emergency cover.
- [x] Keep uncompressed frames on the GPU with direct D3D11 to AMD AMF encoding. Verify decoded cover and frame count through stalls.
- [ ] Add GPU-resident paths for NVIDIA NVENC and Intel Quick Sync.
- [ ] Verify on physical NVIDIA and Intel hardware and measure game frame times under load.

## Standalone protected GPU output

- [x] Generate a separate 720p D3D11 texture from masked content for local recording.
- [x] Bind output requests to the approved source, mask revision, session and frame sequence.
- [x] Verify preview isolation and cover during private review in a decoded recording.
- [x] Move delivery and cover scheduling out of the renderer before supporting other hosts.

## M2 — Capture and desktop controls

- [x] Add window selection, identity checks and manual opaque rectangles.
- [x] Apply opaque masks in D3D11 before texture transfer and verify pixels before canvas compositing.
- [x] Feed the local preview from Windows Graphics Capture via a bounded D3D11 texture pool.
- [x] Verify masked output, color changes, resize, minimization and closure with generated windows.
- [ ] Build the Electron shell and React dashboard, settings and local preview.
- [ ] Show shortcut availability, source name, connection health and cover reason.
- [ ] Test real games, fullscreen changes, window recreation, HDR, hybrid GPUs and GPU reset.

**Exit test.** A tester selects a dummy game, covers a fake chat panel, previews the result and triggers the shield without looking at the dashboard. Verify the received frames.

## M3 — Vopicast private alpha

- [ ] Implement the protected source and connection indicator in a separate Vopicast change.
- [ ] Add a guided rehearsal with a locally recorded sample and explicit deletion.
- [ ] Check wide and vertical output, replay, recording and scene changes.
- [ ] Define optional audio mute behavior with the receiving studio. Keep video-only scope visible.
- [ ] Measure resource use against the same game and stream without VopiShield.

**Exit test.** Pass the [receiver test matrix](testing.md) and watch five creators rehearse with dummy content. Record confusion, unwanted cover events and recovery time.

## M4 — OBS and distribution

- [ ] Build a native OBS source using the same protected output contract.
- [ ] Verify compatibility on a documented OBS version and test multiple active scenes.
- [ ] Test installation, upgrades, rollback and removal. Complete the [release checklist](release.md).

**Exit test.** Both hosts pass the same interruption tests independently. Publish the exact supported combinations and known limits.

## Later experiments

Evaluate local OCR and ONNX detection on synthetic email, message and token examples. Measure missed exposures, false alarms, added latency and GPU use. Try a bounded delay before release of analyzed frames. Keep detection experimental until the results justify a specific, limited claim.

## Decisions to revisit

| Question                                                    | Decision point | Evidence                                         |
| ----------------------------------------------------------- | -------------- | ------------------------------------------------ |
| Can the receiver use shared GPU textures on hybrid laptops? | M1             | Adapter compatibility tests and failure behavior |
| How long can a stale frame remain visible?                  | M1             | Timed interruption recordings at 30 and 60 fps   |
| Should audio mute with video?                               | M3             | Host capabilities and creator rehearsal feedback |
