import type { ShareTarget, VideoSettings } from './schemas'

export interface Size {
  width: number
  height: number
}
/** Exactly what an output renders and encodes. */
export interface VideoPlan extends Size {
  fps: number
  mbps: number
}

/** Keep in step with VideoSettings in native/recorder/settings.hpp. */
const SMALLEST = 160
const LARGEST = 4096
const MIN_MBPS = 4
const MAX_MBPS = 120

/** Bits per pixel. Text needs far more than film at the same size. */
const DENSITY = { best: 0.22, balanced: 0.12, small: 0.06 } as const

/** Encoders need even sizes. Rounding up never drops a row of the window. */
const even = (value: number) =>
  Math.min(LARGEST, Math.max(SMALLEST, 2 * Math.ceil(value / 2 - 0.001)))

function outputSize(
  source: Size,
  { resolution, shape }: Pick<VideoSettings, 'resolution' | 'shape'>,
): Size {
  let { width, height } = source
  if (shape === 'wide') {
    // The smallest 16:9 frame that holds the whole window at full size.
    height =
      resolution === 'original'
        ? Math.max(height, (width * 9) / 16)
        : Number(resolution)
    width = (height * 16) / 9
  } else if (resolution !== 'original') {
    const scale = Math.min(1, Number(resolution) / height)
    width *= scale
    height *= scale
  }
  const fit = Math.min(1, LARGEST / width, LARGEST / height)
  return { width: even(width * fit), height: even(height * fit) }
}

function bitrate(
  { width, height }: Size,
  fps: number,
  quality: VideoSettings['quality'],
) {
  // Twice the frames do not hold twice the detail.
  const frames = fps === 60 ? 45 : 30
  const mbps = (width * height * frames * DENSITY[quality]) / 1e6
  return Math.min(MAX_MBPS, Math.max(MIN_MBPS, Math.round(mbps)))
}

export function planVideo(
  source: Size,
  settings: VideoSettings,
  target: 'file' | ShareTarget = 'file',
): VideoPlan {
  const { fps, quality, resolution } = settings
  // Video apps only accept the standard camera sizes.
  const size =
    target === 'camera'
      ? resolution === '720'
        ? { width: 1280, height: 720 }
        : { width: 1920, height: 1080 }
      : outputSize(source, settings)
  return { ...size, fps, mbps: bitrate(size, fps, quality) }
}

/** Raw frames pass through a pipe to FFmpeg, unlike the direct GPU path. */
const PIPE_PIXELS_PER_SECOND = 150e6

/** Gives up frames first and sharpness last. */
export function limitForPipe(
  plan: VideoPlan,
  quality: VideoSettings['quality'],
): VideoPlan {
  const { width, height } = plan
  const load = (fps: number) => width * height * fps
  if (load(plan.fps) <= PIPE_PIXELS_PER_SECOND) return plan
  const scale = Math.min(1, Math.sqrt(PIPE_PIXELS_PER_SECOND / load(30)))
  const size =
    scale < 1
      ? { width: even(width * scale - 2), height: even(height * scale - 2) }
      : { width, height }
  return { ...size, fps: 30, mbps: bitrate(size, 30, quality) }
}
