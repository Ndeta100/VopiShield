import {
  coverStyleSchema,
  DEFAULT_COVER_STYLE,
  DEFAULT_HIDING,
  DEFAULT_VIDEO_SETTINGS,
  hidingSchema,
  videoSettingsSchema,
  type CoverStyle,
  type Hiding,
  type VideoSettings,
} from '../../shared/schemas'

const VIDEO = 'video-settings'
const HIDING = 'hiding'
const STYLE = 'cover-style'

function load<T>(
  key: string,
  schema: { parse(value: unknown): T },
  fallback: T,
): T {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    return schema.parse(saved)
  } catch {
    return fallback
  }
}
function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage is optional: the settings still apply to this session.
  }
}

export const loadSettings = (): VideoSettings =>
  load(VIDEO, videoSettingsSchema, DEFAULT_VIDEO_SETTINGS)
export const saveSettings = (settings: VideoSettings): void =>
  save(VIDEO, settings)

export const loadHiding = (): Hiding =>
  load(HIDING, hidingSchema, DEFAULT_HIDING)
export const saveHiding = (hiding: Hiding): void => save(HIDING, hiding)

export const loadStyle = (): CoverStyle =>
  load(STYLE, coverStyleSchema, DEFAULT_COVER_STYLE)
export const saveStyle = (style: CoverStyle): void => save(STYLE, style)
