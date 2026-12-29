import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

test(
  'WGC refuses a zero window handle, invalid commands and polling after shutdown',
  { skip: process.platform !== 'win32' },
  () => {
    const capture = createRequire(import.meta.url)('../build/VopiCapture.node')
    assert.throws(() => capture(1, 0), /WGC error/)
    assert.throws(() => capture(99, 0), /WGC error/)
    capture(0, 0)
    assert.throws(() => capture(2, 0), /WGC error/)
    assert.throws(() => capture(5, 0), /WGC error/)
  },
)
