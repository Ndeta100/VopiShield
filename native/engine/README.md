# VopiShield Guard

A C++20 Windows x64 process controls admission of masked snapshots to the standalone recorder. The process owns the Ctrl + Shift + F9 registration, window checks, monotonic deadline and approval state. It has no network listener, logs, screenshots or video data.

## Build

Close VopiShield before rebuilding. With Visual Studio C++ Build Tools, CMake and the Windows SDK on PATH, run `npm run build:native` from the repository root. The launcher checks for `build/VopiShieldGuard.exe`.

The tested cross-build uses MinGW-w64 GCC 10 on Linux. From the project root run

```sh
mkdir -p build
x86_64-w64-mingw32-g++-posix -std=c++20 -Wall -Wextra -Werror -O2 -static -s native/engine/main.cpp -o build/VopiShieldGuard.exe -luser32
```

## Current protocol

Electron starts one child with private inherited stdin/stdout pipes. One ASCII command per line, maximum 80 characters. Never send titles, pixels or raw keys. IDs are unsigned decimal integers. The bridge limits outstanding commands to eight and the renderer holds at most one frame awaiting a reply.

| Command | Successful reply | Meaning |
| --- | --- | --- |
| P hwnd | PREVIEW id | Invalidate the old session and bind a window. Zero selects the built-in synthetic slide. |
| A id | ARMED id | Approve the reviewed session once. Begin the 250 ms deadline. |
| F id sequence | FRAME sequence | Approve a strictly newer snapshot in the active session and renew its deadline. |
| C | OK 0 | Cover and invalidate approval. |

Startup emits READY with a shortcut availability flag. Window loss, timeout or shortcut emit !window, !timeout or !shortcut with the session ID. Invalid input latches cover and replies DENIED. Oversized lines terminate the process. A dead child disables recording until restart.

The window check samples visibility, minimization, process and thread IDs and client size. It cannot detect all changes between polls or prove that pixels are safe. The timer measures frame requests, not actual motion or capture freshness. The [window recorder](../recorder/README.md) schedules its own cover when the renderer stops responding.

## Verification

Run `npm test` on Windows for protocol and state tests. After `npm run build`, run `npm run smoke` for three synthetic recording checks and source loss. The third test stalls the test renderer and terminates its own helper. Verify the physical shortcut separately before using a new machine.

The [window capture module](../capture/README.md) applies fixed masks to shared D3D11 textures before handing them to the local renderer. Protected studio output remains future work. The proposed studio protocol in the contracts directory is separate from this private child protocol.
