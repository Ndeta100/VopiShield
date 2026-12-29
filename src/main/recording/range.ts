export interface ByteRange {
  start: number
  /** Inclusive. */
  end: number
}

/** Reads a Range header. Null when it asks for bytes that do not exist. */
export function parseRange(
  header: string | null,
  size: number,
): ByteRange | null {
  if (size <= 0) return null
  if (!header) return { start: 0, end: size - 1 }
  const match = /^bytes=(\d*)-(\d*)$/.exec(header)
  if (!match || (!match[1] && !match[2])) return null
  // "-500" means the last 500 bytes.
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]))
  const end =
    match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1
  return start <= end ? { start, end } : null
}
