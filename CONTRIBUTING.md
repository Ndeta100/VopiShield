# Development

You need Windows 11 x64, Node.js 22.12 or later, CMake and Visual Studio C++ Build Tools with the Windows SDK.

```bat
npm ci
npm run build:native
npm run build
npm start
```

`npm run dev` starts the app with live reload. `npm run package` builds an unsigned installer in `release/`.

## Checks

| Command               | What it covers                                                                  | Needs             |
| --------------------- | ------------------------------------------------------------------------------- | ----------------- |
| `npm run check`       | Formatting, lint, types and unit tests                                          | Node.js           |
| `npm run test:native` | C++ unit tests, guard protocol, decoded recordings during a controller stall    | Native build      |
| `npm run smoke`       | Real capture, masks, recording, interruptions and recovery, checked in the file | GPU and a desktop |

CI runs the first two. Run the smoke test yourself before merging changes to capture, recording, approval or the guard. It opens synthetic windows for about 45 seconds and saves screenshots to `dist/screenshots`. A failed run can leave synthetic clips in the temporary directory.

The smoke test simulates the shortcut message. Test the physical shortcut by hand, including conflicts with other apps.

## Rules for the approval path

[studio-session.ts](src/main/studio-session.ts) and [studio-controller.ts](src/renderer/studio/studio-controller.ts) decide when output may show the window.

- Fail closed. Any error, timeout or lost process ends in a cover.
- After every `await`, check that the route or epoch has not changed.
- Resuming always takes a user action.
- Add a test for each new interruption.

A few limits exist in both C++ and TypeScript. [limits.ts](src/shared/limits.ts) and [schemas.ts](src/shared/schemas.ts) name the matching native file.

See the [guard](native/guard/README.md), [capture](native/capture/README.md) and [recorder](native/recorder/README.md) guides for protocols and cross-compilation, and the [roadmap](docs/roadmap.md) for planned work.
