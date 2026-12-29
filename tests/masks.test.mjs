import test from 'node:test'
import assert from 'node:assert/strict'
import { encodeMasks } from '../desktop/masks.cjs'

test('mask packet matches outward canvas bounds and clips at bottom right', () => {
  const packet = encodeMasks(42, [
    { x: 12.4, y: 19.2, w: 50.5, h: 90.8 },
    { x: 1200, y: 700, w: 80, h: 20 },
  ])
  assert.deepEqual(
    Array.from({ length: 9 }, (_, i) => packet.readUInt32LE(i * 4)),
    [42, 12, 19, 64, 111, 1200, 700, 1280, 720],
  )
  assert.deepEqual(encodeMasks(43, []), Buffer.from([43, 0, 0, 0]))
})
test('mask encoder rejects corrupt bounds, overflow and excessive counts', () => {
  const rect = { x: 0, y: 0, w: 5, h: 5 }
  for (const bad of [
    { x: -1 },
    { w: NaN },
    { y: Infinity },
    { w: 0 },
    { h: 721 },
    { x: 1280 },
  ]) {
    assert.throws(() => encodeMasks(1, [{ ...rect, ...bad }]))
  }
  assert.throws(() => encodeMasks(0, []))
  assert.throws(() => encodeMasks(1, new Array(65).fill(rect)))
  assert.equal(encodeMasks(1, new Array(64).fill(rect)).length, 1028)
})

import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

test(
  'native copy regions protect portrait, ultrawide and overlapping masks',
  { skip: process.platform !== 'win32' },
  () => {
    execFileSync(
      fileURLToPath(new URL('../build/MaskGeometryTest.exe', import.meta.url)),
      { windowsHide: true },
    )
  },
)
