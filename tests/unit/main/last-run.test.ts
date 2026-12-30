import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { LastRun } from '../../../src/main/last-run'

let folder: string
let marker: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'vopi-last-run-'))
  marker = join(folder, 'running')
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

test('says nothing after a proper end', () => {
  const first = new LastRun(marker)
  expect(first.crashed).toBe(false)
  first.end()
  expect(new LastRun(marker).crashed).toBe(false)
})

test('names the recording that was running during a crash', () => {
  const video = join(folder, 'video.mp4')
  writeFileSync(video, 'x')
  new LastRun(marker).recordingTo(video)
  const next = new LastRun(marker)
  expect(next.crashed).toBe(true)
  expect(next.recording).toBe(video)
})

test('names nothing that was finished before or is gone', () => {
  const first = new LastRun(marker)
  first.recordingTo(join(folder, 'gone.mp4'))
  expect(new LastRun(marker)).toMatchObject({ crashed: true, recording: null })
  expect(new LastRun(marker)).toMatchObject({ crashed: true, recording: null })
})

test('does without a place to write', () => {
  const run = new LastRun(join(folder, 'missing', 'running'))
  run.recordingTo('x')
  run.end()
  expect(run.crashed).toBe(false)
})
