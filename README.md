# VopiShield · standalone Windows alpha

Select a window, hide what is private, then record it locally or share it through OBS, Zoom, Teams or Discord. If anything stalls or crashes, the output goes dark. This build requires Windows and Node.js with npm.

## Start

Double-click **Start VopiShield.cmd**. The launcher checks the guard, capture module and native recorder. It installs missing dependencies including FFmpeg and builds missing components. See [development setup](CONTRIBUTING.md) for the Windows build tools.

1. **Choose a window.** Only that window is recorded, never the rest of your screen.
2. **Private text is hidden for you**: email addresses, card numbers, passwords and keys. Add names or other words under **Hide automatically**.
3. **Recording a browser?** Click **Hide tabs** to keep its tabs, address bar, bookmarks and side panels out of the video. Tested with Chrome, Edge and Firefox.
4. **Drag over anything else you want to hide.** It is covered in the video. **Hide area** does the same with one click. You can add, move or remove areas while recording too.
5. **Record**, pick a file name, and press **Stop recording** when you are done. **Pause** leaves a gap in the file.
6. **Trim** the start and the end if you like. This saves a copy without the parts you cut, and keeps the full recording. Play the file back before you share it.

You can resize or minimize the window while recording. The video keeps its size, and is dark while the window changes or is minimized. If you drew your own areas, it stays dark until you have checked them at the new size. Closing the window ends the recording and saves it. **Shield now**, or **Ctrl + Shift + F9**, blacks out the whole picture until you choose **Review window** and **Resume output**. After a short stall of the computer the picture goes dark and continues by itself.

## Share it live

Choose a window, hide what you need to, then open the **Share** tab. Everything there runs at the same time as a recording, and each output starts and stops on its own.

| Output          | How to use it                                                                                                                  | Needs                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| **Camera**      | Pick **VopiShield Camera** in Zoom, Teams, Discord, OBS or a browser                                                           | Windows 11, one-time admin step |
| **Live window** | Share or capture the window **VopiShield Live Output**, never the whole screen                                                 | Windows 10 or 11                |
| **Sound**       | Choose a second playback device. With a virtual cable installed, select that cable as the microphone in your meeting or in OBS | Windows 11, a second device     |

**Shield now** and every automatic cover reach all outputs at once. Private review never appears in any of them.

- The first time you start the camera, Windows asks for administrator approval to install it. The camera exists only while it is on, and shows a dark cover until you approve a window. Uninstalling VopiShield removes it.
- Some apps list cameras only at startup. Start the camera first, or reopen the app.
- Meeting apps often mirror your own view of a camera. Other people see it the right way round.
- Windows silences a capture together with the app it comes from. Shared sound therefore plays on a second device instead of your usual speakers, where you would hear it twice.

## Hide automatically

VopiShield reads the window on this computer and covers private text before a picture reaches a recording, the camera or the live window. The covers follow the text while you scroll. Your screen is never saved or sent anywhere. Turn each kind on or off in the **Privacy** tab, also while recording.

No detection finds everything. On [320 generated pages](docs/detection.md) it hid 98.9% of 2,460 private texts, and fewer should be expected in real apps. A password is only found when a label such as "Password" stands next to it or above it. Watch the preview, and draw an area over anything that must never show. Text on photos, in moving video, and text that is still being typed can be visible. Checking adds a few hundredths of a second of delay. [How it works](native/detect/README.md)

**Hide tabs** appears when you choose a browser. Only the page stays visible. While VopiShield cannot find the page, for example in the first moment, everything is covered. Edge and Firefox tell VopiShield where the page is through Windows accessibility, which can make very large pages a little slower.

**Look of hidden parts** sets the color of every cover, or a frosted look. Frosted glass is made from the colors around a cover. The hidden text itself is not in the video, so it cannot be recovered the way some blurs can.

## Assistant

Say what you want in your own words, such as “hide my name, John Smith”. The **Assistant** tab uses the AI plan you already have. It is optional, and off until you connect it.

- **ChatGPT.** Choose **Continue with ChatGPT** and sign in in your browser. This needs ChatGPT Plus or Pro and uses your plan. OpenAI [allows this for open-source apps](https://developers.openai.com/siwc/token-sharing-open-source).
- **Claude.** Choose **Add to Claude**. Your own Claude app then controls VopiShield, on the plan you have there. Anthropic [does not let other apps sign in with a Claude plan](https://code.claude.com/docs/en/legal-and-compliance), so VopiShield never asks you to.
- **Command-line AI apps.** Turn on **Other AI apps**, then register the server that comes with VopiShield, for example `claude mcp add vopishield -- node "<install folder>\resources\assistant-server.mjs"`. In a development build it is `dist/mcp/server.mjs`.

The assistant can hide more, change how covers and the video look, start and stop a recording, and turn on the shield. It cannot show anything again, lift the shield or turn sound on. The AI service receives what you type and the VopiShield settings. It never receives your screen, videos, window titles or the words that are already hidden.

## Masks and sound

- Drag an area to move it, or its edge to resize it. With the keyboard, select it in the list and use the arrow keys, with **Shift** to resize.
- An area hides what is under it from the moment you add it. Anything recorded earlier stays in the file.
- **Sound on**, next to the record button, records only the selected app and is muted while the shield is on. It needs Windows 11. Windows separates sound by app and not by tab, so a browser's other tabs are included. Open what you share in a different browser to keep them apart.
- After saving, use **Show in folder** or **Delete recording**.

## Limits

Use dummy information first. Areas you draw stay at fixed coordinates. Scrolling, internal layout changes and in-window notifications can expose content outside them. Automatic hiding can miss private text. Source loss or detected capture size change disconnects the preview and requests a cover. Stop the recording before choosing another window. The camera and live window can switch, and stay covered until you approve the new one.

The native recorder keeps writing a dark cover when the interface stalls or approvals stop. Its watchdog targets 250 ms. GPU load, buffering and encoder delays can affect timing. Longer freezes can disconnect preview and require a new window selection. Crashes can leave partial files. The demo needs a responsive interface. Other apps’ screen shares remain unchanged.

## Native window capture

The [C++ module](native/capture/README.md) captures the selected window only. Closing it disconnects the source. Unsupported capture fails without switching to the desktop.

## GPU privacy masks

With a selected Windows app, the capture module applies up to 64 fixed black rectangles before the GPU texture enters the preview. Drag within nine display pixels of an edge to snap to it. Edges are rounded outward and padded by a source pixel.

The demo slide uses the canvas path only. To test Direct3D, choose a real window containing dummy information. The initial local preview shows the selected content until you draw a mask.

## Protected GPU output

Window recordings default to H.264 MP4 at 30 fps. **Auto encoder** checks hardware with synthetic frames before recording. Look below the preview for **AMD AMF · GPU direct** during recording. If that path is unavailable, the recorder tries NVIDIA NVENC, AMD AMF, Intel Quick Sync and CPU · H.264 in order. Choose WebM in the save dialog for CPU · VP8. The demo uses WebM only.

GPU direct keeps uncompressed video in GPU memory through masking, color conversion and H.264 encoding. Only compressed video goes to the MP4 writer. The other recording paths still transfer raw pixels through CPU memory. Game performance depends on the system and workload.

The recorder receives a dedicated frame with your masks applied. By default it has the exact size of the window, so text stays as sharp as on your screen. Under **Settings** you can choose a lower resolution, a smaller file, 30 or 60 fps, or a 16:9 shape with black bars. The longest side is at most 4096 pixels. Encoders without the direct GPU path fall back to 30 fps for very large windows. The recorder stays covered during **Review window** until you select **Resume output**.

Other apps receive the same output through the [camera](native/camera/README.md) or the live window.

## Native guard

Check for **Protected** in the header. Each masked snapshot needs a fresh approval from the [C++ Windows helper](native/guard/README.md). Window invalidation, a guard timeout or the emergency shortcut revokes approval. Review before resuming. If the helper exits, stop the recording and restart VopiShield. There is no unguarded recording fallback.

## Implementation and plans

Electron hosts a [React dashboard](src/renderer/App.tsx) and capture worker. The [native recorder](native/recorder/README.md) schedules window frames and passes them to a local FFmpeg process. Only the demo uses MediaRecorder. No account is required, except for the optional assistant.

```
src/main        Electron main: approval rules, capture, recording, IPC
src/preload     The only bridge between the dashboard and main
src/renderer    React dashboard, sandboxed and offline
src/shared      IPC contract, payload schemas and limits
native/         C++20 guard, capture module, recorder and their tests
tests/          Unit, native protocol and end-to-end tests
docs/           Architecture, roadmap, testing, release and proposals
```

- [Roadmap](docs/roadmap.md) and [product design](docs/product.md)
- [Architecture](docs/architecture.md) and [proposed studio protocol](docs/proposals/studio-protocol.md)
- [Testing](docs/testing.md), [privacy rules](SECURITY.md) and [release checklist](docs/release.md)

## License

[GPL-3.0-or-later](LICENSE). See the [third-party notices](THIRD_PARTY_NOTICES.md).
