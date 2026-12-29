import { describe, expect, test } from 'vitest'
import { adjust, grab, nudge } from '../../../src/renderer/studio/mask-geometry'
import { maskSchema } from '../../../src/shared/schemas'

const mask = { x: 100, y: 100, w: 200, h: 100 }
const drag = (from: [number, number], to: [number, number]) => {
  const start = { x: from[0], y: from[1] }
  return adjust(grab([mask], start)!, start, { x: to[0], y: to[1] })
}

describe('grab', () => {
  test('prefers the topmost mask and ignores empty space', () => {
    expect(grab([mask, mask], { x: 200, y: 150 })?.index).toBe(1)
    expect(grab([mask], { x: 500, y: 500 })).toBeNull()
  })
})

describe('adjust', () => {
  test('dragging the middle moves without resizing', () => {
    expect(drag([200, 150], [230, 140])).toEqual({ ...mask, x: 130, y: 90 })
  })

  test('dragging a corner resizes both sides', () => {
    expect(drag([300, 200], [340, 260])).toEqual({ ...mask, w: 240, h: 160 })
    expect(drag([100, 100], [80, 90])).toEqual({ x: 80, y: 90, w: 220, h: 110 })
  })

  test.each<[from: [number, number], to: [number, number]]>([
    [
      [200, 150],
      [-5000, -5000],
    ],
    [
      [200, 150],
      [5000, 5000],
    ],
    [
      [100, 100],
      [5000, 5000],
    ],
    [
      [300, 200],
      [-5000, -5000],
    ],
    [
      [300, 200],
      [5000, 5000],
    ],
  ])('dragging %o to %o stays a valid mask', (from, to) => {
    expect(maskSchema.safeParse(drag(from, to)).success).toBe(true)
  })
})

test('the keyboard moves and resizes within the canvas', () => {
  expect(nudge(mask, 8, -8, false)).toEqual({ ...mask, x: 108, y: 92 })
  expect(nudge(mask, 8, -8, true)).toEqual({ ...mask, w: 208, h: 92 })
  const corner = { x: 1200, y: 700, w: 80, h: 20 }
  expect(nudge(corner, 8, 8, false)).toEqual(corner)
  expect(nudge(corner, 8, 8, true)).toEqual(corner)
})
