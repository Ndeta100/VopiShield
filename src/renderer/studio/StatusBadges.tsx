import { isSharing, type StudioState } from './studio-controller'
import { videoLabel } from './video-label'

const formatTime = (seconds: number) =>
  new Date(seconds * 1000).toISOString().slice(11, 19)

function status(state: StudioState): { label: string; live: boolean } {
  const { phase, mode, seconds, paused } = state
  const label = {
    starting: 'Starting…',
    warming: 'Starting…',
    recording: (paused ? 'Paused · ' : '') + formatTime(seconds),
    saving: 'Saving…',
  }
  if (phase !== 'idle')
    return { label: label[phase], live: phase === 'recording' && !paused }
  if (isSharing(state)) return { label: 'Sharing', live: true }
  return { label: mode === 'preview' ? 'Ready' : 'Private', live: false }
}

/** What happens right now, and the size of the video. */
export function StatusBadges({ state }: { state: StudioState }) {
  const { label, live } = status(state)
  const covered = state.mode === 'covered' || state.mode === 'review'
  const video = videoLabel(state)
  if (!video && !live) return null
  return (
    <div className="badges">
      <small className={live ? 'live' : ''}>{label}</small>
      {covered && <small>Blacked out</small>}
      {!covered && state.minimized && <small>Window minimized</small>}
      {video && <small>{video}</small>}
    </div>
  )
}
