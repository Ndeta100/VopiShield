import { CANVAS_HEIGHT, CANVAS_WIDTH } from '../../shared/limits'
import type { Mask } from '../../shared/schemas'
import type { Point } from '../lib/frames'

export interface Grip {
  index: number
  mask: Mask
  /** Which edges follow the pointer. None means the whole mask moves. */
  edges: { left: boolean; right: boolean; top: boolean; bottom: boolean }
}

const REACH = 12
export const MIN_MASK_SIZE = 5

const clamp = (value: number, low: number, high: number) =>
  Math.min(Math.max(value, low), high)

/** Finds the topmost mask at a point and the edges close to it. */
export function grab(masks: readonly Mask[], { x, y }: Point): Grip | null {
  for (let index = masks.length - 1; index >= 0; index--) {
    const mask = masks[index]!
    const { x: left, y: top, w, h } = mask
    if (
      x < left - REACH ||
      x > left + w + REACH ||
      y < top - REACH ||
      y > top + h + REACH
    )
      continue
    const nearLeft = Math.abs(x - left) <= REACH
    const nearTop = Math.abs(y - top) <= REACH
    return {
      index,
      mask,
      edges: {
        // On a tiny mask both edges are close: follow only one of them.
        left: nearLeft,
        right: !nearLeft && Math.abs(x - left - w) <= REACH,
        top: nearTop,
        bottom: !nearTop && Math.abs(y - top - h) <= REACH,
      },
    }
  }
  return null
}

function move({ x, y, w, h }: Mask, dx: number, dy: number): Mask {
  return {
    x: clamp(x + dx, 0, CANVAS_WIDTH - w),
    y: clamp(y + dy, 0, CANVAS_HEIGHT - h),
    w,
    h,
  }
}

/** Applies a drag to a gripped mask and keeps it inside the canvas. */
export function adjust({ mask, edges }: Grip, start: Point, end: Point): Mask {
  const dx = end.x - start.x
  const dy = end.y - start.y
  if (!edges.left && !edges.right && !edges.top && !edges.bottom)
    return move(mask, dx, dy)
  let left = mask.x
  let top = mask.y
  let right = mask.x + mask.w
  let bottom = mask.y + mask.h
  if (edges.left) left = clamp(left + dx, 0, right - MIN_MASK_SIZE)
  if (edges.right) right = clamp(right + dx, left + MIN_MASK_SIZE, CANVAS_WIDTH)
  if (edges.top) top = clamp(top + dy, 0, bottom - MIN_MASK_SIZE)
  if (edges.bottom)
    bottom = clamp(bottom + dy, top + MIN_MASK_SIZE, CANVAS_HEIGHT)
  return { x: left, y: top, w: right - left, h: bottom - top }
}

/** Moves a mask, or its bottom right corner when resizing. */
export function nudge(
  mask: Mask,
  dx: number,
  dy: number,
  resize: boolean,
): Mask {
  if (!resize) return move(mask, dx, dy)
  const { x, y, w, h } = mask
  return {
    x,
    y,
    w: clamp(w + dx, MIN_MASK_SIZE, CANVAS_WIDTH - x),
    h: clamp(h + dy, MIN_MASK_SIZE, CANVAS_HEIGHT - y),
  }
}
