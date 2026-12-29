import { Square, SquareDashed, Video } from 'lucide-react'
import { VIDEO_OPTIONS } from '../../shared/schemas'
import { MAX_MASKS } from '../../shared/limits'
import { canEditMasks } from './MaskPanel'
import {
  isBusy,
  isSharing,
  type StudioController,
  type StudioState,
} from './studio-controller'

interface Props {
  controller: StudioController
  state: StudioState
}

const FIELDS = [
  { key: 'height', label: 'Resolution', unit: 'p' },
  { key: 'fps', label: 'Frame rate', unit: ' FPS' },
  { key: 'mbps', label: 'Target bitrate', unit: ' Mbps' },
] as const

export function RecordingBar({ controller, state }: Props) {
  const { mode, phase, native, online, applying, masks } = state
  const busy = phase !== 'idle'
  const recording = phase === 'warming' || phase === 'recording'
  const canStart = online && mode === 'preview' && !applying

  return (
    <div className="line bottom">
      {native && !isBusy(state) ? (
        <SettingsForm controller={controller} state={state} />
      ) : (
        <RecordingSummary state={state} />
      )}
      <span className="spacer" />
      <button
        id="mask"
        disabled={!canEditMasks(state) || masks.length >= MAX_MASKS}
        onClick={() => void controller.addMask()}
      >
        <SquareDashed aria-hidden />
        Hide an area
      </button>
      <button
        id="record"
        className={recording ? 'danger' : 'primary'}
        disabled={busy ? !recording : !canStart}
        onClick={() =>
          void (recording
            ? controller.stopRecording()
            : controller.startRecording())
        }
      >
        {recording ? <Square aria-hidden /> : <Video aria-hidden />}
        {phase === 'warming'
          ? 'Stop startup'
          : phase === 'recording'
            ? 'Stop recording'
            : busy
              ? 'Please wait…'
              : 'Record video'}
      </button>
    </div>
  )
}

function SettingsForm({ controller, state }: Props) {
  return (
    <details>
      <summary>Video settings</summary>
      <div
        className="video-options"
        role="group"
        aria-label="Window recording settings"
      >
        {FIELDS.map(({ key, label, unit }) => (
          <label key={key}>
            {label}
            <select
              id={'video-' + key}
              value={state.settings[key]}
              onChange={(event) =>
                controller.updateSettings({
                  [key]: Number(event.target.value),
                })
              }
            >
              {VIDEO_OPTIONS[key].map((value) => (
                <option key={value} value={value}>
                  {value}
                  {unit}
                </option>
              ))}
            </select>
          </label>
        ))}
        <label>
          App sound
          <input
            id="video-audio"
            type="checkbox"
            checked={state.settings.audio}
            onChange={(event) =>
              controller.updateSettings({ audio: event.target.checked })
            }
          />
        </label>
      </div>
    </details>
  )
}

function RecordingSummary({ state }: { state: StudioState }) {
  const { native, settings, info } = state
  if (!native)
    return (
      <div>
        <strong>720p · WebM</strong>
        <p>Video only · No audio</p>
      </div>
    )
  if (!info && isSharing(state))
    return (
      <div>
        <strong>{`${settings.height}p · ${settings.fps} FPS`}</strong>
        <p>Settings are fixed while you share</p>
      </div>
    )
  return (
    <div>
      <strong>
        {`${settings.height}p · ${settings.fps} FPS · ${settings.mbps} Mbps · ${info?.format ?? 'Video'}`}
      </strong>
      <p>
        {(info?.encoder ?? 'Auto encoder') +
          (settings.audio ? ' · App sound' : ' · No audio')}
      </p>
    </div>
  )
}
