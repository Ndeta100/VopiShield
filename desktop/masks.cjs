const MAX_MASKS = 64
// Match the existing canvas footprint, including its extra edge pixel.
function encodeMasks(version, masks) {
  if (
    !Number.isInteger(version) ||
    version < 1 ||
    version > 0xffffffff ||
    !Array.isArray(masks) ||
    masks.length > MAX_MASKS
  )
    throw Error('Invalid mask update')
  const data = Buffer.alloc(4 + 16 * masks.length)
  data.writeUInt32LE(version)
  for (let i = 0; i < masks.length; i++) {
    const { x, y, w, h } = masks[i]
    if (
      ![x, y, w, h].every(Number.isFinite) ||
      x < 0 ||
      y < 0 ||
      w <= 0 ||
      h <= 0 ||
      x + w > 1280.000001 ||
      y + h > 720.000001
    )
      throw Error('Invalid mask rectangle')
    const left = Math.floor(x),
      top = Math.floor(y)
    const offset = 4 + 16 * i
    data.writeUInt32LE(left, offset)
    data.writeUInt32LE(top, offset + 4)
    data.writeUInt32LE(Math.min(1280, left + Math.ceil(w) + 1), offset + 8)
    data.writeUInt32LE(Math.min(720, top + Math.ceil(h) + 1), offset + 12)
  }
  return data
}
module.exports = { encodeMasks }
