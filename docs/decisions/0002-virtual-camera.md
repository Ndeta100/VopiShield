# 2. Use the Windows 11 virtual camera API

Accepted, 2026-12-29.

## Context

Meeting apps accept a camera more readily than a shared window. Windows offers three ways to provide one: a kernel driver, a DirectShow filter, or `MFCreateVirtualCamera`.

## Decision

Use `MFCreateVirtualCamera` with a small COM media source. A kernel driver needs Microsoft's signature and can crash the computer. A DirectShow filter is loaded into every video app, and Store and sandboxed apps ignore it.

- The camera exists only for this user and only while the process that created it is alive.
- Frames cross from the recorder to the camera service through a local pipe in system memory, as NV12.
- Setup is a separate program. The app itself never runs as administrator.

## Consequences

- The camera needs Windows 11. Windows 10 users have the live window.
- Installing asks for administrator approval once, because the camera service only loads components registered for the whole computer.
- Copying frames through a pipe costs some CPU time. Sharing GPU textures with a service in another session would save it, but adds a failure mode on computers with two GPUs.
- One user at a time can run the camera on a shared computer.
