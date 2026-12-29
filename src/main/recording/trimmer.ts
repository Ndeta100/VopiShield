import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, parse } from 'node:path'
import { logger } from '../logger'

/** A free name next to the recording: "clip (trimmed 2).mp4". */
export function trimmedName(
  file: string,
  taken: (path: string) => boolean = existsSync,
): string {
  const { dir, name, ext } = parse(file)
  const base = name.replace(/ \(trimmed(?: \d+)?\)$/, '')
  for (let i = 1; ; i++) {
    const path = join(
      dir,
      `${base} (trimmed${i > 1 ? ` ${String(i)}` : ''})${ext}`,
    )
    if (!taken(path)) return path
  }
}

/**
 * The picture is encoded again. A copy could only start at a key frame, and
 * would keep the seconds before it inside the file: invisible in a player, but
 * easy to bring back. What was cut must be gone.
 */
export function trimArgs(
  input: string,
  output: string,
  from: number,
  to: number,
): string[] {
  const webm = output.toLowerCase().endsWith('.webm')
  return [
    ...['-nostdin', '-loglevel', 'error', '-progress', 'pipe:1', '-n'],
    ...['-ss', from.toFixed(3), '-i', input, '-t', (to - from).toFixed(3)],
    ...['-map', '0:v:0', '-map', '0:a?', '-map_metadata', '-1'],
    ...(webm
      ? ['-c:v', 'libvpx', '-crf', '8', '-b:v', '8M', '-cpu-used', '4']
      : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17']),
    ...(webm
      ? ['-c:a', 'libopus', '-b:a', '160k']
      : ['-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart']),
    ...['-pix_fmt', 'yuv420p', output],
  ]
}

/** Reads how many seconds are done from FFmpeg's progress lines. */
export function parseProgress(text: string): number | null {
  const last = [...text.matchAll(/^out_time_us=(\d+)$/gm)].at(-1)
  return last ? Number(last[1]) / 1e6 : null
}

const SHORTEST_SECONDS = 0.1

/** Cuts the last recording into a new file. The original stays untouched. */
export class Trimmer {
  readonly #ffmpeg: string
  readonly #lastFile: () => string | null
  readonly #replace: (file: string) => void
  readonly #onProgress: (share: number) => void
  #child: ChildProcess | null = null

  constructor(
    ffmpeg: string,
    lastFile: () => string | null,
    replace: (file: string) => void,
    onProgress: (share: number) => void,
  ) {
    this.#ffmpeg = ffmpeg
    this.#lastFile = lastFile
    this.#replace = replace
    this.#onProgress = onProgress
  }

  async trim(from: number, to: number): Promise<boolean> {
    const input = this.#lastFile()
    if (!input || this.#child || to - from < SHORTEST_SECONDS) return false
    const output = trimmedName(input)
    const child = spawn(this.#ffmpeg, trimArgs(input, output, from, to), {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    this.#child = child
    child.stdout.on('data', (data: Buffer) => {
      const done = parseProgress(data.toString())
      if (done !== null) this.#onProgress(Math.min(1, done / (to - from)))
    })
    const code = await new Promise<number | null>((resolve) => {
      child.on('error', () => resolve(-1))
      child.on('close', resolve)
    })
    this.#child = null
    // A new recording may have finished meanwhile. It stays the last one.
    if (code === 0) {
      if (this.#lastFile() === input) this.#replace(output)
      return true
    }
    if (!child.killed) logger.error('Trimming failed with code', code)
    await rm(output, { force: true }).catch(() => {})
    return false
  }

  cancel(): void {
    this.#child?.kill()
  }
}
