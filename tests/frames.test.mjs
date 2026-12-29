import test from 'node:test'
import assert from 'node:assert/strict'
import { box, fit, paint } from '../app/frames.mjs'
test('reverse drag creates a positive rectangle', () => {
  assert.deepEqual(box({ x: 90, y: 100 }, { x: 20, y: 10 }), {
    x: 20,
    y: 10,
    w: 70,
    h: 90,
  })
})
test('portrait sources stay centered without cropping', () => {
  assert.deepEqual(fit(360, 720), [460, 0, 360, 720])
})
test('opaque mask draws last with outward rounding', () => {
  const ops = []
  paint(
    {
      drawImage() {
        ops.push('video')
      },
      fillRect(...a) {
        ops.push([this.fillStyle, ...a])
      },
    },
    { width: 1280, height: 720 },
    [{ x: 12.4, y: 19.2, w: 50.5, h: 90.8 }],
  )
  assert.deepEqual(ops.slice(1), ['video', ['#000', 12, 19, 52, 92]])
})
