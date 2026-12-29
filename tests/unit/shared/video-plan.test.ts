import { describe, expect, test } from 'vitest'
import { DEFAULT_VIDEO_SETTINGS as best } from '../../../src/shared/schemas'
import { limitForPipe, planVideo } from '../../../src/shared/video-plan'

const tall = { width: 1344, height: 1440 }

describe('planning a video', () => {
  test('by default, every pixel of the window is kept', () => {
    expect(planVideo(tall, best)).toMatchObject({ ...tall, fps: 60 })
  })

  test('odd sizes grow by one pixel instead of losing one', () => {
    expect(planVideo({ width: 1345, height: 901 }, best)).toMatchObject({
      width: 1346,
      height: 902,
    })
  })

  test('a lower resolution keeps the shape and never enlarges', () => {
    const settings = { ...best, resolution: '720' } as const
    expect(planVideo(tall, settings)).toMatchObject({ width: 672, height: 720 })
    expect(planVideo({ width: 800, height: 600 }, settings)).toMatchObject({
      width: 800,
      height: 600,
    })
  })

  test('a wide frame holds the whole window at full size', () => {
    const settings = { ...best, shape: 'wide' } as const
    expect(planVideo(tall, settings)).toMatchObject({
      width: 2560,
      height: 1440,
    })
    expect(planVideo(tall, { ...settings, resolution: '1080' })).toMatchObject({
      width: 1920,
      height: 1080,
    })
  })

  test.each([
    [{ width: 7680, height: 2160 }, 'window'],
    [{ width: 1000, height: 8000 }, 'wide'],
    [{ width: 40, height: 20 }, 'window'],
  ] as const)('%o stays within what encoders accept', (source, shape) => {
    const { width, height } = planVideo(source, { ...best, shape })
    for (const side of [width, height]) {
      expect(side % 2).toBe(0)
      expect(side).toBeGreaterThanOrEqual(160)
      expect(side).toBeLessThanOrEqual(4096)
    }
  })

  test('the bitrate follows the picture and the quality', () => {
    const small = planVideo({ width: 800, height: 600 }, best).mbps
    const large = planVideo({ width: 3440, height: 1440 }, best).mbps
    expect(large).toBeGreaterThan(small * 5)
    expect(planVideo(tall, { ...best, quality: 'small' }).mbps).toBeLessThan(
      planVideo(tall, best).mbps,
    )
  })

  test('the camera only uses sizes that video apps accept', () => {
    expect(planVideo(tall, best, 'camera')).toMatchObject({
      width: 1920,
      height: 1080,
    })
  })
})

describe('encoders behind a pipe', () => {
  test('give up frames before sharpness', () => {
    const plan = planVideo({ width: 2560, height: 1440 }, best)
    expect(limitForPipe(plan, 'best')).toMatchObject({
      width: 2560,
      height: 1440,
      fps: 30,
    })
  })

  test('shrink only what is still too large', () => {
    const plan = planVideo({ width: 3840, height: 2160 }, best)
    const { width, height, fps } = limitForPipe(plan, 'best')
    expect(width * height * fps).toBeLessThanOrEqual(150e6)
    expect(width / height).toBeCloseTo(16 / 9, 1)
  })

  test('leave ordinary windows alone', () => {
    const plan = planVideo({ width: 1280, height: 720 }, best)
    expect(limitForPipe(plan, 'best')).toBe(plan)
  })
})
