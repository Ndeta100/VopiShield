import { Plus, SquareDashed, Trash2, X } from 'lucide-react'
import { MAX_MASKS } from '../../shared/limits'
import type { StudioController, StudioState } from './studio-controller'

interface Props {
  controller: StudioController
  state: StudioState
}

function hint({ applying, masks, drawing, phase }: StudioState): string {
  if (applying) return 'Applying GPU masks…'
  if (masks.length >= MAX_MASKS)
    return `${MAX_MASKS} masks in use. Remove one to add another.`
  if (drawing) return 'Drag across the preview to cover an area.'
  if (phase !== 'idle') return 'Stop recording to edit masks.'
  return 'Black out fixed areas before recording. Masks stay in place when content moves.'
}

export function MaskPanel({ controller, state }: Props) {
  const { masks, drawing, mode, phase, applying, native, sourceName } = state
  const locked = mode !== 'preview' || phase !== 'idle' || applying
  return (
    <article>
      <div className="line">
        <SquareDashed aria-hidden />
        {native && sourceName ? 'GPU privacy masks' : 'Privacy masks'}
        <span className="spacer" />
        <small>{masks.length}</small>
      </div>
      <p>{hint(state)}</p>
      <div className="list">
        {masks.map((_, index) => (
          <button
            key={index}
            disabled={locked}
            onClick={() => void controller.removeMask(index)}
          >
            Remove mask {index + 1}
            <Trash2 aria-hidden />
          </button>
        ))}
      </div>
      <button
        id="mask"
        className="add"
        disabled={locked || masks.length >= MAX_MASKS}
        onClick={() => controller.toggleDrawing()}
      >
        {drawing ? <X aria-hidden /> : <Plus aria-hidden />}
        {drawing ? 'Cancel drawing' : 'Draw mask'}
      </button>
    </article>
  )
}
