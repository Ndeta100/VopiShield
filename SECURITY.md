# Privacy and security design

- Keep capture and analysis local. Do not retain screenshots, OCR text, window titles, stream keys or raw frame dumps in diagnostics.
- Record rehearsals only after a deliberate action. Show the save location and provide playback and deletion controls.
- Use least privilege, local peer checks, bounded messages and explicit receiver authorization. Review crash dumps for sensitive data before sharing.
- Never describe the whole desktop as protected. Other sources, audio, in-game overlays, earlier recordings and downstream buffers can reveal information.
- Treat a single unexpected private frame in a supported test as a release blocker. Reproduce using generated data.
- Before public testing, publish a private vulnerability reporting channel. Keep real secrets and recordings out of public issues.

## Enforced today

- The dashboard is sandboxed, isolated from Node and limited by a content security policy. Network requests and permission prompts are denied.
- Main checks the sender and validates every payload in [ipc.ts](src/main/ipc.ts) before a handler runs.
- Packaged builds ignore the test hook, disable Node flags and load code only from an integrity-checked archive.
- Logs hold event names, encoder choices and error codes. Never add window titles, file paths or pixels.
