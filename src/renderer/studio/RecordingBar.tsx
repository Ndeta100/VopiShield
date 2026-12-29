import { Cast, Square, Video } from 'lucide-react'
import { VIDEO_OPTIONS } from '../../shared/schemas'
import type { StudioController, StudioState } from './studio-controller'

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
  const { mode, phase, native, online, drawing, applying } = state
  const busy = phase !== 'idle'
  const recording = phase === 'warming' || phase === 'recording'
  const live = state.info?.format === 'Live window'
  const canStart = online && mode === 'preview' && !drawing && !applying

  return (
    <div className="line bottom">
      {native && !busy ? (
        <SettingsForm controller={controller} state={state} />
      ) : (
        <RecordingSummary state={state} />
      )}
      <span className="spacer" />
      {native && !busy && (
        <button
          id="live"
          disabled={!canStart}
          title="Opens a protected window to share in OBS, Zoom, Teams or Discord"
          onClick={() => void controller.startRecording('live')}
        >
          <Cast aria-hidden />
          Go live
        </button>
      )}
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
            ? live
              ? 'Stop live output'
              : 'Stop recording'
            : busy
              ? 'Please wait…'
              : 'Record video'}
      </button>
    </div>
  )
}

function SettingsForm({ controller, state }: Props) {
  return (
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
  if (info?.format === 'Live window')
    return (
      <div>
        <strong>{`${settings.height}p · ${settings.fps} FPS · Live`}</strong>
        <p>Share the window “VopiShield Live Output”</p>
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
