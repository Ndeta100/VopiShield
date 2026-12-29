import { execFile } from 'node:child_process'
import type { ShareTarget, VideoSettings } from '../../shared/schemas'
import { limitForPipe, type VideoPlan } from '../../shared/video-plan'

export const ENCODER_NAMES = {
  amf_gpu: 'AMD AMF · GPU direct',
  nvenc: 'NVIDIA NVENC',
  amf: 'AMD AMF',
  qsv: 'Intel Quick Sync',
  x264: 'CPU · H.264',
  vp8: 'CPU · VP8',
} as const
export type Codec = keyof typeof ENCODER_NAMES
/** Shared outputs encode nothing. */
export type Sink = Codec | ShareTarget

/** Hardware first, CPU last. The first encoder to pass a probe wins. */
const H264_PREFERENCE = ['amf_gpu', 'nvenc', 'amf', 'qsv', 'x264'] as const
const PROBE_TIMEOUT_MS = 3500

export type Probe = (codec: Codec) => Promise<boolean>

export function videoArgs({ width, height, fps, mbps }: VideoPlan): string[] {
  return [`${width}x${height}`, String(fps), String(mbps)]
}

/** Only the direct GPU path can take any size at any speed. */
export const planFor = (
  codec: Codec,
  plan: VideoPlan,
  quality: VideoSettings['quality'],
): VideoPlan => (codec === 'amf_gpu' ? plan : limitForPipe(plan, quality))

/** Encodes a few synthetic black frames to check that a codec really works. */
export function createProbe(
  recorder: string,
  ffmpeg: string,
  planOf: (codec: Codec) => VideoPlan,
): Probe {
  return (codec) =>
    new Promise((resolve) => {
      execFile(
        recorder,
        [ffmpeg, '--probe', codec, ...videoArgs(planOf(codec))],
        { timeout: PROBE_TIMEOUT_MS, windowsHide: true },
        (error) => resolve(!error),
      )
    })
}

export async function selectEncoder(
  destination: string,
  probe: Probe,
): Promise<Codec> {
  if (/\.webm$/i.test(destination)) return 'vp8'
  if (!/\.mp4$/i.test(destination))
    throw new Error('Unsupported recording format')
  for (const codec of H264_PREFERENCE) {
    if (await probe(codec)) return codec
  }
  throw new Error('No H.264 encoder available')
}
