import { expect, test } from 'vitest'
import { encodeMasks } from '../../../src/main/capture/mask-packet'

const rect = { x: 0, y: 0, w: 5, h: 5 }

test('rounds outward and clips at the bottom right', () => {
  const packet = encodeMasks(42, [
    { x: 12.4, y: 19.2, w: 50.5, h: 90.8 },
    { x: 1200, y: 700, w: 80, h: 20 },
  ])
  const values = Array.from({ length: 9 }, (_, i) => packet.readUInt32LE(i * 4))
  expect(values).toEqual([42, 12, 19, 64, 111, 1200, 700, 1280, 720])
  expect(encodeMasks(43, [])).toEqual(Buffer.from([43, 0, 0, 0]))
})

test.each([
  { x: -1 },
  { w: NaN },
  { y: Infinity },
  { w: 0 },
  { h: 721 },
  { x: 1280 },
])('rejects corrupt bounds %o', (bad) => {
  expect(() => encodeMasks(1, [{ ...rect, ...bad }])).toThrow()
})

test('rejects bad revisions and more than 64 masks', () => {
  expect(() => encodeMasks(0, [])).toThrow()
  expect(() => encodeMasks(2 ** 32, [])).toThrow()
  expect(() =>
    encodeMasks(
      1,
      Array.from({ length: 65 }, () => rect),
    ),
  ).toThrow()
  expect(
    encodeMasks(
      1,
      Array.from({ length: 64 }, () => rect),
    ),
  ).toHaveLength(1028)
})
