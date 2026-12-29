# Privacy and security design

- Keep capture and analysis local. Do not retain screenshots, OCR text, window titles, stream keys or raw frame dumps in diagnostics.
- Record rehearsals only after a deliberate action. Show the save location and provide playback and deletion controls.
- Use least privilege, local peer checks, bounded messages and explicit receiver authorization. Review crash dumps for sensitive data before sharing.
- Never describe the whole desktop as protected. Other sources, audio, in-game overlays, earlier recordings and downstream buffers can reveal information.
- Treat a single unexpected private frame in a supported test as a release blocker. Reproduce using generated data.
- Before public testing, publish a private vulnerability reporting channel. Keep real secrets and recordings out of public issues.

## Enforced today

- The dashboard is sandboxed, isolated from Node and limited by a content security policy. Network requests and permission prompts are denied. Its own window is hidden from screen capture, so a private review cannot leak into a full-screen share.
- The app itself makes two kinds of network requests, both only after the user asks: an update check against GitHub Releases, and requests to OpenAI once the user signs in with ChatGPT.
- An AI assistant is treated as untrusted. [One list](src/shared/assistant.ts) defines all it can do, and main checks every call against it. A call can add protection but never remove it, lift the shield or turn sound on. No answer contains pixels, recognized text, window titles or hidden words.
- The ChatGPT sign-in uses the system browser, PKCE and a listener on this computer that accepts one answer. Tokens are encrypted with the Windows account of the user, never reach the dashboard and are never logged. Signing out revokes them.
- Other AI apps connect through a named pipe that Windows lets only the user, administrators and the system write to. It exists only while **Other AI apps** is on. Any program the user runs could then use the same limited list.
- Every output is a separate process that covers itself. They share one approval, so a cover always reaches all of them.
- The camera component runs inside the Windows camera service. It reads frames from one local pipe that only this user and the service can open, checks every size before using it, and shows its own cover after 250 ms without a frame.
- Installing the camera is the only step that needs an administrator. The setup program carries the component inside itself and installs it to Program Files, where standard programs cannot replace it.
- App sound is opt-in, limited to the selected app and its child processes, and silent whenever the picture is covered.
- Main checks the sender and validates every payload in [ipc.ts](src/main/ipc.ts) before a handler runs.
- Packaged builds ignore the test hook, disable Node flags and load code only from an integrity-checked archive.
- Logs hold event names, encoder choices and error codes. Never add window titles, file paths or pixels.
