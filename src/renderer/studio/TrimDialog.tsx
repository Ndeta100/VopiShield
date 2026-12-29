import { Pause, Play, X } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { StudioController, StudioState } from './studio-controller'

interface Props {
  controller: StudioController
  state: StudioState
  onClose: () => void
}

const SHORTEST = 0.5
const STEP = 0.05

export const formatPosition = (seconds: number): string => {
  const tenths = Math.round(seconds * 10)
  const minutes = Math.floor(tenths / 600)
  const rest = ((tenths % 600) / 10).toFixed(1).padStart(4, '0')
  return `${String(minutes)}:${rest}`
}

/** Cuts the start and the end of the last recording. */
export function TrimDialog({ controller, state, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { trimming } = state
  // The copy replaces the file. Keep showing the one that is being cut.
  const [file] = useState(state.files)
  useEffect(() => dialog.current?.showModal(), [])
  return (
    <dialog
      ref={dialog}
      className="picker trimmer"
      aria-labelledby="trim-title"
      onCancel={(event) => {
        if (trimming !== null) event.preventDefault()
      }}
      onClose={onClose}
    >
      <TrimEditor
        controller={controller}
        trimming={trimming}
        file={file}
        onClose={() => dialog.current?.close()}
      />
    </dialog>
  )
}

interface EditorProps {
  controller: StudioController
  trimming: number | null
  file: number
  onClose: () => void
}

function TrimEditor({ controller, trimming, file, onClose }: EditorProps) {
  const video = useRef<HTMLVideoElement>(null)
  const [length, setLength] = useState(0)
  const [range, setRange] = useState({ from: 0, to: 0 })
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [failed, setFailed] = useState(false)
  const { from, to } = range
  const busy = trimming !== null
  const share = (seconds: number) => `${String((seconds / length) * 100)}%`

  const show = (seconds: number) => {
    video.current?.pause()
    if (video.current) video.current.currentTime = seconds
  }
  const move = (edge: 'from' | 'to', value: number) => {
    const next =
      edge === 'from'
        ? { from: Math.min(value, to - SHORTEST), to }
        : { from, to: Math.max(value, from + SHORTEST) }
    setRange(next)
    show(next[edge])
  }
  const toggle = () => {
    const player = video.current
    if (!player) return
    if (!player.paused) return player.pause()
    if (player.currentTime < from || player.currentTime >= to - 0.1)
      player.currentTime = from
    void player.play()
  }
  const save = async () => {
    video.current?.pause()
    setFailed(false)
    if (await controller.trimRecording(from, to)) onClose()
    else setFailed(true)
  }

  return (
    <div className="picker-body">
      <div className="picker-head">
        <h2 id="trim-title">Trim recording</h2>
        <button
          className="icon"
          aria-label="Close"
          disabled={busy}
          onClick={() => {
            video.current?.pause()
            onClose()
          }}
        >
          <X aria-hidden />
        </button>
      </div>
      <video
        ref={video}
        src={`vopi-recording://last/${String(file)}`}
        preload="auto"
        onLoadedMetadata={({ currentTarget: { duration } }) => {
          if (!Number.isFinite(duration)) return
          setLength(duration)
          setRange({ from: 0, to: duration })
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={({ currentTarget }) => {
          setPosition(currentTarget.currentTime)
          if (currentTarget.currentTime >= to && !currentTarget.paused)
            currentTarget.pause()
        }}
      />
      <div
        className="cut"
        style={
          {
            '--from': length ? share(from) : '0%',
            '--to': length ? share(to) : '100%',
            '--at': length ? share(position) : '0%',
          } as CSSProperties
        }
      >
        <i aria-hidden />
        <b aria-hidden />
        <input
          id="trim-from"
          type="range"
          aria-label="Start"
          aria-valuetext={formatPosition(from)}
          min={0}
          max={length}
          step={STEP}
          value={from}
          disabled={busy || !length}
          onChange={({ target }) => move('from', target.valueAsNumber)}
        />
        <input
          id="trim-to"
          type="range"
          aria-label="End"
          aria-valuetext={formatPosition(to)}
          min={0}
          max={length}
          step={STEP}
          value={to}
          disabled={busy || !length}
          onChange={({ target }) => move('to', target.valueAsNumber)}
        />
      </div>
      <div className="cut-times">
        <span>{formatPosition(from)}</span>
        <strong>{formatPosition(to - from)} long</strong>
        <span>{formatPosition(to)}</span>
      </div>
      {failed && !busy && (
        <p role="alert">The copy was not saved. The recording is unchanged.</p>
      )}
      <div className="cut-actions">
        <button disabled={busy || !length} onClick={toggle}>
          {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
          {playing ? 'Pause' : 'Play selection'}
        </button>
        {busy ? (
          <button onClick={() => controller.cancelTrim()}>
            Cancel · {Math.round(trimming * 100)} %
          </button>
        ) : (
          <button
            id="trim-save"
            className="primary"
            disabled={!length}
            onClick={() => void save()}
          >
            Save copy
          </button>
        )}
      </div>
    </div>
  )
}
