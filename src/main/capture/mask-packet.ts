import { CANVAS_HEIGHT, CANVAS_WIDTH } from '../../shared/limits'
import { masksSchema, type Mask } from '../../shared/schemas'

/**
 * Packs masks for wgc::Capture::configure: a uint32 revision followed by
 * left, top, right and bottom per mask. Edges round outward with one extra
 * pixel so the GPU mask always covers at least the canvas footprint.
 */
export function encodeMasks(revision: number, input: Mask[]): Buffer {
  if (!Number.isInteger(revision) || revision < 1 || revision > 0xffffffff)
    throw new Error('Invalid mask revision')
  const masks = masksSchema.parse(input)
  const data = Buffer.alloc(4 + 16 * masks.length)
  data.writeUInt32LE(revision)
  masks.forEach(({ x, y, w, h }, index) => {
    const left = Math.floor(x)
    const top = Math.floor(y)
    const offset = 4 + 16 * index
    data.writeUInt32LE(left, offset)
    data.writeUInt32LE(top, offset + 4)
    data.writeUInt32LE(
      Math.min(CANVAS_WIDTH, left + Math.ceil(w) + 1),
      offset + 8,
    )
    data.writeUInt32LE(
      Math.min(CANVAS_HEIGHT, top + Math.ceil(h) + 1),
      offset + 12,
    )
  })
  return data
}
