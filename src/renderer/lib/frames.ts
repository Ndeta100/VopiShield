import { CANVAS_HEIGHT, CANVAS_WIDTH } from '../../shared/limits'
import {
  DEFAULT_COVER_STYLE,
  type CoverStyle,
  type Mask,
} from '../../shared/schemas'

export interface Point {
  x: number
  y: number
}

/** Within this many display pixels of an edge, a mask snaps to the edge. */
const SNAP = 9

export function box(a: Point, b: Point): Mask {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  }
}

/** Centers a source inside the canvas without cropping it. */
export function fit(
  width: number,
  height: number,
): [x: number, y: number, w: number, h: number] {
  const scale = Math.min(CANVAS_WIDTH / width, CANVAS_HEIGHT / height)
  const w = width * scale
  const h = height * scale
  return [(CANVAS_WIDTH - w) / 2, (CANVAS_HEIGHT - h) / 2, w, h]
}

/** Converts a pointer position to canvas coordinates. */
export function toCanvas(
  pointer: Point,
  bounds: { left: number; top: number; width: number; height: number },
): Point {
  const scale = (distance: number, length: number, extent: number) => {
    // Rounded corners clip a pointer that starts at the exact edge.
    if (distance <= SNAP) return 0
    if (distance >= length - SNAP) return extent
    return (distance * extent) / length
  }
  return {
    x: scale(pointer.x - bounds.left, bounds.width, CANVAS_WIDTH),
    y: scale(pointer.y - bounds.top, bounds.height, CANVAS_HEIGHT),
  }
}

export function drawCover(context: CanvasRenderingContext2D): void {
  context.fillStyle = '#111827'
  context.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT)
  context.textAlign = 'center'
  context.fillStyle = '#75ebc3'
  context.font = '600 44px Segoe UI'
  context.fillText('Privacy shield on', 640, 364)
  context.textAlign = 'left'
}

function fill(
  context: CanvasRenderingContext2D,
  { look, color }: CoverStyle,
): string | CanvasGradient {
  if (look === 'solid') return color
  const gradient = context.createLinearGradient(
    0,
    0,
    CANVAS_WIDTH,
    CANVAS_HEIGHT,
  )
  for (let i = 0; i <= 12; i++)
    gradient.addColorStop(i / 12, i % 2 ? '#b9bfd3' : '#a3a9c0')
  return gradient
}

/** Masks round outward. */
export function drawMasks(
  context: CanvasRenderingContext2D,
  masks: readonly Mask[],
  style = DEFAULT_COVER_STYLE,
): void {
  context.fillStyle = fill(context, style)
  for (const { x, y, w, h } of masks)
    context.fillRect(
      Math.floor(x),
      Math.floor(y),
      Math.ceil(w) + 1,
      Math.ceil(h) + 1,
    )
}

/** Marks a mask with a border and a handle on each corner. */
export function drawOutline(
  context: CanvasRenderingContext2D,
  { x, y, w, h }: Mask,
): void {
  context.fillStyle = '#0008'
  context.fillRect(x, y, w, h)
  context.strokeStyle = '#fff'
  context.lineWidth = 2
  context.strokeRect(x, y, w, h)
  context.fillStyle = '#fff'
  for (const left of [x, x + w])
    for (const top of [y, y + h]) context.fillRect(left - 4, top - 4, 8, 8)
}

/** Draws a source with its masks on top. */
export function paint(
  context: CanvasRenderingContext2D,
  source: HTMLCanvasElement,
  masks: readonly Mask[],
  style = DEFAULT_COVER_STYLE,
): void {
  context.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT)
  context.drawImage(source, ...fit(source.width, source.height))
  drawMasks(context, masks, style)
}

/** Draws the synthetic practice slide. */
export function drawPractice(g: CanvasRenderingContext2D): void {
  g.fillStyle = '#e7eaff'
  g.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT)
  g.fillStyle = '#5545cc'
  g.fillRect(0, 0, 22, CANVAS_HEIGHT)
  g.font = 'bold 23px Segoe UI'
  g.fillText('PRACTICE     /     SAMPLE SLIDE', 90, 110)
  g.fillStyle = '#171d3a'
  g.font = 'bold 72px Segoe UI'
  g.fillText('Design workshop', 85, 250)
  g.font = '34px Segoe UI'
  g.fillText('Try hiding the access code below.', 90, 323)
  g.fillStyle = 'white'
  g.fillRect(90, 406, 730, 170)
  g.fillStyle = '#606778'
  g.font = '26px Segoe UI'
  g.fillText('DEMO ACCESS CODE', 125, 461)
  g.fillStyle = '#171d3a'
  g.font = 'bold 56px Consolas'
  g.fillText('714 602', 125, 535)
  const rings = ['#6352eb', '#9f99ff', '#34389c', '#8390f7', '#6c60dd']
  rings.forEach((color, index) => {
    g.fillStyle = color
    g.beginPath()
    g.arc(1270, 680, 410 - index * 78, 0, Math.PI * 2)
    g.fill()
  })
}
