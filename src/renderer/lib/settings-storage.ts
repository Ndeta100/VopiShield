import {
  DEFAULT_VIDEO_SETTINGS,
  videoSettingsSchema,
  type VideoSettings,
} from '../../shared/schemas'

const KEY = 'video-settings'

export function loadSettings(): VideoSettings {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    return videoSettingsSchema.parse(saved)
  } catch {
    return DEFAULT_VIDEO_SETTINGS
  }
}

export function saveSettings(settings: VideoSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {
    // Storage is optional: the settings still apply to this session.
  }
}
