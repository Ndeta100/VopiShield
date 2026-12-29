import {
  CircleCheck,
  FolderOpen,
  Info,
  Play,
  Scissors,
  Trash2,
  X,
} from 'lucide-react'
import type { StudioController, StudioState } from './studio-controller'

interface Props {
  controller: StudioController
  state: StudioState
  onTrim: () => void
}

export function Toast({ controller, state, onTrim }: Props) {
  const { notice, saved, phase } = state
  const finished = saved && phase === 'idle'
  return (
    <div className="notice glass" hidden={!notice}>
      {finished ? <CircleCheck aria-hidden /> : <Info aria-hidden />}
      <p role="status">{notice}</p>
      {finished && (
        <>
          <button
            className="primary"
            onClick={() => void controller.playRecording()}
          >
            <Play aria-hidden />
            Play
          </button>
          <button id="trim" onClick={onTrim}>
            <Scissors aria-hidden />
            Trim
          </button>
          <button onClick={() => void controller.revealRecording()}>
            <FolderOpen aria-hidden />
            Show in folder
          </button>
          <button
            className="icon"
            aria-label="Delete recording"
            title="Delete recording"
            onClick={() => void controller.discardRecording()}
          >
            <Trash2 aria-hidden />
          </button>
        </>
      )}
      <button
        className="icon"
        aria-label="Dismiss"
        title="Dismiss"
        onClick={() => controller.notify('')}
      >
        <X aria-hidden />
      </button>
    </div>
  )
}
