# Development

On Windows with Node.js 22, npm, CMake and Visual Studio C++ Build Tools with the Windows SDK, from this directory run

```bat
npm ci
npm run build:native
npm run build
npm start
```

Rebuild after modifying the Next.js interface. The launcher reuses an existing export.

- `npm test` runs native capture input tests, geometry tests, the Windows guard protocol test and the reference model and a decoded native recording during a controller stall.
- `npm run smoke` after building launches the Windows app, masks a synthetic slide, records to a temporary file, requests a shield, samples decoded pixels and captures a generated test window. A second clip uses automatic H.264 selection and checks native GPU texture updates, a fixed mask, preview-only marker exclusion, private review, explicit resume and resize cover. It then tests minimization, re-selection and closure. A third clip checks portrait output, a renderer stall, manual resume and forced guard termination. It writes a dashboard screenshot to out/preview.png. A failed test can leave synthetic WebM or MP4 files in the temporary directory.
- Test shortcut registration and timing manually, including conflicts with other apps. The smoke test simulates the shortcut message.

See the [guard guide](native/engine/README.md) and [capture guide](native/capture/README.md) for cross-compilation and protocol details. See [the project plan](PROJECT_PLAN.md).
