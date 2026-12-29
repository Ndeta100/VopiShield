import encoding from '../desktop/encoding.cjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, unlinkSync, rmdirSync, existsSync } from 'node:fs'
import ffmpeg from 'ffmpeg-static'

for (const [extension, codec] of [
  ['webm', 'vp8'],
  ['mp4', 'x264'],
  ['mp4', 'amf_gpu'],
]) {
  test(
    'native clock writes ' + codec + ' cover through a stalled controller',
    { skip: process.platform !== 'win32', timeout: 15000 },
    async (t) => {
      if (
        codec === 'amf_gpu' &&
        (await encoding.selectEncoder('probe.mp4')) !== codec
      )
        return t.skip('Direct AMD encoder unavailable on this adapter')
      const dir = mkdtempSync(join(tmpdir(), 'shield-clock-'))
      const file = join(dir, 'cover.' + extension)
      const child = spawn('build/VopiRecorder.exe', [ffmpeg, file, codec], {
        windowsHide: true,
      })
      const lines = []
      t.after(() => {
        child.kill()
        if (existsSync(file)) unlinkSync(file)
        rmdirSync(dir)
      })
      const finished = once(child, 'close')
      createInterface({ input: child.stdout }).on('line', (line) => {
        lines.push(line)
        if (line.startsWith('READY')) {
          child.stdin.write('A 1\n', () => {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1200)
            child.stdin.write('S\n')
          })
        }
      })
      assert.equal((await finished)[0], 0, lines.join(','))
      assert.ok(lines.includes('FAULT 1 0'), lines.join(','))
      const [, frames, covers] = lines.at(-1).split(' ')
      assert.ok(Number(frames) >= 28, lines.at(-1))
      assert.equal(frames, covers)
      const pixels = execFileSync(ffmpeg, [
        '-loglevel',
        'error',
        '-i',
        file,
        '-vf',
        'scale=1:1',
        '-pix_fmt',
        'rgb24',
        '-f',
        'rawvideo',
        'pipe:1',
      ])
      assert.ok(pixels.length >= 28 * 3)
      if (codec === 'amf_gpu')
        assert.equal(pixels.length, (Number(frames) + 1) * 3)
      assert.ok(pixels.every((channel) => channel < 55))
    },
  )
}
