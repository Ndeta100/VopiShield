import { z } from 'zod'
import { CANVAS_HEIGHT, CANVAS_WIDTH, MAX_MASKS } from './limits'

export const VIDEO_OPTIONS = {
  /** Original keeps every pixel of the window. The others are heights. */
  resolution: ['original', '1440', '1080', '720'],
  fps: [30, 60],
  quality: ['best', 'balanced', 'small'],
  /** The shape of the window itself, or 16:9 with bars around it. */
  shape: ['window', 'wide'],
} as const

export const videoSettingsSchema = z.strictObject({
  resolution: z.literal(VIDEO_OPTIONS.resolution),
  fps: z.literal(VIDEO_OPTIONS.fps),
  quality: z.literal(VIDEO_OPTIONS.quality),
  shape: z.literal(VIDEO_OPTIONS.shape),
  /** Record the selected app's own sound. Never the microphone. */
  audio: z.boolean(),
})
export type VideoSettings = z.infer<typeof videoSettingsSchema>
export const DEFAULT_VIDEO_SETTINGS: VideoSettings = {
  resolution: 'original',
  fps: 60,
  quality: 'best',
  shape: 'window',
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

/** What VopiShield finds and hides by itself. */
export const hidingSchema = z.strictObject({
  emails: z.boolean(),
  cards: z.boolean(),
  keys: z.boolean(),
  /** Hide everything of a browser but the page. Added in version 0.2. */
  browser: z.boolean().default(false),
  words: z.array(z.string().trim().min(2).max(64)).max(50),
})
export type Hiding = z.infer<typeof hidingSchema>
export const DEFAULT_HIDING: Hiding = {
  emails: true,
  cards: true,
  keys: true,
  browser: false,
  words: [],
}

/** How everything hidden looks in the video. */
export const coverStyleSchema = z.strictObject({
  /** Frosted looks like a blur, but never contains what it covers. */
  look: z.enum(['solid', 'frosted']),
  color: z.string().regex(/^#[0-9a-f]{6}$/),
})
export type CoverStyle = z.infer<typeof coverStyleSchema>
export const DEFAULT_COVER_STYLE: CoverStyle = {
  look: 'solid',
  color: '#000000',
}

/** Outputs that other apps can use while VopiShield runs. */
export const SHARE_TARGETS = ['live', 'camera', 'sound'] as const
export type ShareTarget = (typeof SHARE_TARGETS)[number]
/** Every output is independent, but all of them share one approval. */
export const outputSchema = z.enum(['file', ...SHARE_TARGETS])
export type OutputTarget = z.infer<typeof outputSchema>

/** Session, sequence, source and revision identifiers all start at one. */
export const idSchema = z.int().positive()
