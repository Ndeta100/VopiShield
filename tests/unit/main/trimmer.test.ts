import { describe, expect, test, vi } from 'vitest'
import { parseRange } from '../../../src/main/recording/range'
import {
  parseProgress,
  trimArgs,
  trimmedName,
} from '../../../src/main/recording/trimmer'

vi.mock('../../../src/main/logger', () => ({ logger: { error: vi.fn() } }))

describe('trimming', () => {
  test('never picks the name of an existing file', () => {
    const taken = new Set<string>()
    const next = (file: string) => {
      const name = trimmedName(file, (path) => taken.has(path))
      taken.add(name)
      return name.replaceAll('\\', '/')
    }
    expect(next('v/clip.mp4')).toBe('v/clip (trimmed).mp4')
    expect(next('v/clip.mp4')).toBe('v/clip (trimmed 2).mp4')
    expect(next('v/clip (trimmed 2).mp4')).toBe('v/clip (trimmed 3).mp4')
  })

  test('encodes the picture again, so that nothing before the cut stays', () => {
    const args = trimArgs('a.mp4', 'b.mp4', 1.5, 4)
    expect(args).not.toContain('copy')
    expect(args.slice(args.indexOf('-ss'), args.indexOf('-map'))).toEqual([
      ...['-ss', '1.500', '-i', 'a.mp4', '-t', '2.500'],
    ])
    expect(trimArgs('a.webm', 'b.webm', 0, 1)).toContain('libvpx')
  })

  test('reads the newest progress', () => {
    expect(parseProgress('out_time_us=1000000\nout_time_us=2500000\n')).toBe(
      2.5,
    )
    expect(parseProgress('out_time_us=N/A\n')).toBeNull()
  })
})

test('byte ranges for the player', () => {
  expect(parseRange(null, 10)).toEqual({ start: 0, end: 9 })
  expect(parseRange('bytes=2-', 10)).toEqual({ start: 2, end: 9 })
  expect(parseRange('bytes=2-400', 10)).toEqual({ start: 2, end: 9 })
  expect(parseRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 })
  for (const bad of ['bytes=10-', 'bytes=-', 'bytes=5-2', 'lines=1-2'])
    expect(parseRange(bad, 10)).toBeNull()
})
