import { ChevronRight, Monitor } from 'lucide-react'
import {
  isSourceLocked,
  type StudioController,
  type StudioState,
} from './studio-controller'

interface Props {
  controller: StudioController
  state: StudioState
  onPick: () => void
}

export function SourcePanel({ controller, state, onPick }: Props) {
  const { sourceName, mode } = state
  const busy = isSourceLocked(state)
  return (
    <article>
      <div className="line">
        <Monitor aria-hidden />
        Source
      </div>
      <button
        className="source"
        disabled={busy || mode === 'loading'}
        onClick={onPick}
      >
        <span>{sourceName || 'Select a window'}</span>
        <ChevronRight aria-hidden />
      </button>
      {sourceName && !busy && (
        <button className="plain" onClick={() => controller.disconnect()}>
          Disconnect
        </button>
      )}
    </article>
  )
}
