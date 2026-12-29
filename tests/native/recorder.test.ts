import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { expect, onTestFinished, test } from 'vitest'
import { createProbe, type Codec } from '../../src/main/recording/encoding'
import { launchRecorder } from '../../src/main/recording/native-recorder'
import { DEFAULT_VIDEO_SETTINGS } from '../../src/shared/schemas'
import { built, ffmpeg, windows } from './binaries'

const binary = built('VopiRecorder.exe')

function temporaryDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'vopishield-native-'))
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

const directAmd =
  windows &&
  (await createProbe(binary, ffmpeg, DEFAULT_VIDEO_SETTINGS)('amf_gpu'))
const formats: [extension: string, codec: Codec][] = [
  ['webm', 'vp8'],
  ['mp4', 'x264'],
]
// Only AMD GPUs can run the direct path.
if (directAmd) formats.push(['mp4', 'amf_gpu'])

test.runIf(windows).each(formats)(
  'the native clock writes a %s %s cover through a stalled controller',
  async (extension, codec) => {
    const file = join(temporaryDirectory(), 'cover.' + extension)
    const child = spawn(binary, [ffmpeg, file, codec], { windowsHide: true })
    onTestFinished(() => void child.kill())
    const lines: string[] = []
    const finished = once(child, 'close')
    createInterface({ input: child.stdout }).on('line', (line) => {
      lines.push(line)
      if (!line.startsWith('READY')) return
      child.stdin.write('A 1\n', () => {
        // Block this thread: the recorder has to cover without any help.
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1200)
        child.stdin.write('S\n')
      })
    })
    expect((await finished)[0], lines.join()).toBe(0)
    // Reason 1: the heartbeat stopped.
    expect(lines).toContain('FAULT 1 1')
    const [, frames, covers] = lines.at(-1)!.split(' ')
    expect(Number(frames)).toBeGreaterThanOrEqual(28)
    expect(frames).toBe(covers)

    // Average every decoded frame down to one pixel: all must be dark.
    const pixels = execFileSync(ffmpeg, [
      ...['-loglevel', 'error', '-i', file, '-vf', 'scale=1:1'],
      ...['-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'],
    ])
    expect(pixels.length).toBeGreaterThanOrEqual(28 * 3)
    if (codec === 'amf_gpu')
      expect(pixels.length).toBe((Number(frames) + 1) * 3)
    expect(Math.max(...pixels)).toBeLessThan(55)
  },
)

test('a missing recorder binary settles instead of hanging', async () => {
  const recorder = launchRecorder({
    binary: built('missing.exe'),
    ffmpeg,
    destination: 'unused.mp4',
    codec: 'x264',
    settings: DEFAULT_VIDEO_SETTINGS,
    requestFrame: () => Promise.resolve(null),
    onFault: () => {},
    onEnded: () => {},
  })
  await expect(recorder.ready).resolves.toBe(false)
  await expect(recorder.stop()).resolves.toBe(false)
})

test.runIf(windows)(
  'live output starts covered, covers a stalled controller and exits',
  async () => {
    const child = spawn(binary, ['-', '-', 'live', '720', '30', '4'])
    onTestFinished(() => void child.kill())
    const lines: string[] = []
    const finished = once(child, 'close')
    createInterface({ input: child.stdout }).on('line', (line) => {
      lines.push(line)
      if (line.startsWith('READY')) child.stdin.write('A 1\n')
      if (line.startsWith('FAULT')) child.stdin.write('S\n')
    })
    expect((await finished)[0], lines.join()).toBe(0)
    const [type, frames, covers] = lines.at(-1)!.split(' ')
    expect(type).toBe('DONE')
    expect(Number(frames)).toBeGreaterThan(0)
    expect(frames).toBe(covers)
  },
)
