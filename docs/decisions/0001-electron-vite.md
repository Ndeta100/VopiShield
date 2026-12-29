# 1. Build with electron-vite instead of Next.js

Accepted, 2026-12-29.

## Context

The dashboard is one offline page. Next.js exported it with inline scripts, which rules out a strict content security policy, and it left the main and preload code unbundled and untyped.

## Decision

Build main, preload and renderer with electron-vite and TypeScript. Keep React. Keep the native programs and their protocols unchanged.

## Consequences

- The dashboard runs under `script-src 'self'`.
- One typed contract in `src/shared/ipc.ts` covers both sides of the bridge.
- The package contains bundled code only, with no `node_modules`.
- Server features of Next.js are gone. The app never used them.
