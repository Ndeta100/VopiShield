import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { openDemoFile } from '../../../src/main/recording/demo-file'

let directory: string
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'vopishield-unit-'))
})
afterEach(() => rmSync(directory, { recursive: true }))

const bytes = (...values: number[]) => new Uint8Array(values).buffer

test('appends chunks in order and rejects writes after closing', () => {
  const path = join(directory, 'demo.webm')
  const file = openDemoFile(path)
  file.write(bytes(1, 2))
  file.write(bytes(3))
  file.close()
  file.close()
  expect([...readFileSync(path)]).toEqual([1, 2, 3])
  expect(() => file.write(bytes(4))).toThrow('Invalid chunk')
})

test('never overwrites an existing file', () => {
  const path = join(directory, 'demo.webm')
  writeFileSync(path, 'keep')
  expect(() => openDemoFile(path)).toThrow()
  expect(readFileSync(path, 'utf8')).toBe('keep')
})
