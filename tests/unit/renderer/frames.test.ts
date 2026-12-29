import { expect, test } from 'vitest'
import { box, fit, paint, toCanvas } from '../../../src/renderer/lib/frames'

test('a reverse drag creates a positive rectangle', () => {
  expect(box({ x: 90, y: 100 }, { x: 20, y: 10 })).toEqual({
    x: 20,
    y: 10,
    w: 70,
    h: 90,
  })
})

test('portrait sources stay centered without cropping', () => {
  expect(fit(360, 720)).toEqual([460, 0, 360, 720])
})

test('pointer positions scale to the canvas and snap to its edges', () => {
  const bounds = { left: 10, top: 20, width: 640, height: 360 }
  expect(toCanvas({ x: 330, y: 200 }, bounds)).toEqual({ x: 640, y: 360 })
  expect(toCanvas({ x: 15, y: 25 }, bounds)).toEqual({ x: 0, y: 0 })
  expect(toCanvas({ x: 645, y: 900 }, bounds)).toEqual({ x: 1280, y: 720 })
})

test('opaque masks draw last and round outward', () => {
  const operations: unknown[] = []
  const context = {
    fillStyle: '',
    clearRect: () => operations.push('clear'),
    drawImage: () => operations.push('video'),
    fillRect(...bounds: number[]) {
      operations.push([this.fillStyle, ...bounds])
    },
  }
  paint(
    context as unknown as CanvasRenderingContext2D,
    { width: 1280, height: 720 } as HTMLCanvasElement,
    [{ x: 12.4, y: 19.2, w: 50.5, h: 90.8 }],
  )
  expect(operations).toEqual(['clear', 'video', ['#000000', 12, 19, 52, 92]])
})
