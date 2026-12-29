import { z } from 'zod'
import { CANVAS_HEIGHT, CANVAS_WIDTH, MAX_MASKS } from './limits'

/** Keep in step with VideoSettings::parse in native/recorder/settings.hpp. */
export const VIDEO_OPTIONS = {
  height: [720, 1080],
  fps: [30, 60],
  mbps: [4, 6, 8, 12, 16, 20],
} as const

export const videoSettingsSchema = z.strictObject({
  height: z.literal(VIDEO_OPTIONS.height),
  fps: z.literal(VIDEO_OPTIONS.fps),
  mbps: z.literal(VIDEO_OPTIONS.mbps),
  /** Record the selected app's own sound. Never the microphone. */
  audio: z.boolean(),
})
export type VideoSettings = z.infer<typeof videoSettingsSchema>
export const DEFAULT_VIDEO_SETTINGS: VideoSettings = {
  height: 720,
  fps: 30,
  mbps: 4,
  audio: false,
}

// Pointer scaling can overshoot the far edge by a rounding error.
const EPSILON = 0.000001

export const maskSchema = z
  .object({
    x: z.number().min(0),
    y: z.number().min(0),
    w: z.number().positive(),
    h: z.number().positive(),
  })
  .refine(
    ({ x, y, w, h }) =>
      x + w <= CANVAS_WIDTH + EPSILON && y + h <= CANVAS_HEIGHT + EPSILON,
    'Mask outside the canvas',
  )
export type Mask = z.infer<typeof maskSchema>
export const masksSchema = z.array(maskSchema).max(MAX_MASKS)

/** Outputs that other apps can use while VopiShield runs. */
export const SHARE_TARGETS = ['live', 'camera', 'sound'] as const
export type ShareTarget = (typeof SHARE_TARGETS)[number]
/** Every output is independent, but all of them share one approval. */
export const outputSchema = z.enum(['file', ...SHARE_TARGETS])
export type OutputTarget = z.infer<typeof outputSchema>

/** Session, sequence, source and revision identifiers all start at one. */
export const idSchema = z.int().positive()
