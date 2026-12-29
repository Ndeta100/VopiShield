import { createRequire } from 'node:module'
import { expect, test } from 'vitest'
import { built, windows } from './binaries'

test.runIf(windows)(
  'capture refuses a zero handle, bad commands and polling after stop',
  () => {
    const capture = createRequire(import.meta.url)(
      built('VopiCapture.node'),
    ) as (command: number, value: number) => Buffer
    expect(() => capture(1, 0)).toThrow(/WGC error/)
    expect(() => capture(99, 0)).toThrow(/WGC error/)
    capture(0, 0)
    expect(() => capture(2, 0)).toThrow(/WGC error/)
    expect(() => capture(5, 0)).toThrow(/WGC error/)
  },
)
