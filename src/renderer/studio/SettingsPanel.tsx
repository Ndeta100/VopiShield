import { ACCENTS, type Appearance } from '../lib/appearance'
import { Segmented } from '../lib/Segmented'
import {
  isBusy,
  type StudioController,
  type StudioState,
} from './studio-controller'

const RESOLUTIONS = [
  { value: 'original', label: 'Original' },
  { value: '1440', label: '1440p' },
  { value: '1080', label: '1080p' },
  { value: '720', label: '720p' },
] as const
const FRAME_RATES = [
  { value: 60, label: '60 fps' },
  { value: 30, label: '30 fps' },
] as const
const QUALITIES = [
  { value: 'best', label: 'Best' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'small', label: 'Small file' },
] as const
const SHAPES = [
  { value: 'window', label: 'Like the window' },
  { value: 'wide', label: 'Wide 16:9' },
] as const
const THEMES = [
  { value: 'system', label: 'System' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
] as const

interface Props {
  controller: StudioController
  state: StudioState
  appearance: Appearance
  onAppearance: (change: Partial<Appearance>) => void
}

export function SettingsPanel(props: Props) {
  const { controller, state, appearance, onAppearance } = props
  const { settings } = state
  const disabled = isBusy(state)
  return (
    <>
      <h2>Video</h2>
      <p>
        {disabled
          ? 'Stop recording and sharing to change these.'
          : 'Original keeps every pixel, so text stays sharp.'}
      </p>
      <Segmented
        name="video-resolution"
        label="Resolution"
        value={settings.resolution}
        options={RESOLUTIONS}
        disabled={disabled}
        onChange={(resolution) => controller.updateSettings({ resolution })}
      />
      <Segmented
        name="video-quality"
        label="Quality"
        value={settings.quality}
        options={QUALITIES}
        disabled={disabled}
        onChange={(quality) => controller.updateSettings({ quality })}
      />
      <Segmented
        name="video-fps"
        label="Smoothness"
        value={settings.fps}
        options={FRAME_RATES}
        disabled={disabled}
        onChange={(fps) => controller.updateSettings({ fps })}
      />
      <Segmented
        name="video-shape"
        label="Shape"
        value={settings.shape}
        options={SHAPES}
        disabled={disabled}
        onChange={(shape) => controller.updateSettings({ shape })}
      />
      <h2>Appearance</h2>
      <Segmented
        name="theme"
        label="Theme"
        value={appearance.theme}
        options={THEMES}
        onChange={(theme) => onAppearance({ theme })}
      />
      <fieldset className="field">
        <legend>Color</legend>
        <div className="swatches">
          {ACCENTS.map((accent) => (
            <input
              key={accent}
              type="radio"
              name="accent"
              aria-label={accent}
              title={accent}
              data-accent={accent}
              checked={appearance.accent === accent}
              onChange={() => onAppearance({ accent })}
            />
          ))}
        </div>
      </fieldset>
      <button
        className="quiet"
        disabled={disabled}
        onClick={() => void controller.checkForUpdate()}
      >
        Check for updates
      </button>
    </>
  )
}
