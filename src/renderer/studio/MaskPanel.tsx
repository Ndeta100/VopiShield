import { Plus, SquareDashed, Trash2, X } from 'lucide-react'
import { MAX_MASKS } from '../../shared/limits'
import type { StudioController, StudioState } from './studio-controller'

interface Props {
  controller: StudioController
  state: StudioState
}

const STEP = 8
const STEPS: Record<string, [dx: number, dy: number] | undefined> = {
  ArrowLeft: [-STEP, 0],
  ArrowRight: [STEP, 0],
  ArrowUp: [0, -STEP],
  ArrowDown: [0, STEP],
}

function hint({ applying, masks, drawing, phase }: StudioState): string {
  if (applying) return 'Applying GPU masks…'
  if (masks.length >= MAX_MASKS)
    return `${MAX_MASKS} masks in use. Remove one to add another.`
  if (drawing) return 'Drag across the preview to cover an area.'
  if (phase !== 'idle') return 'Stop recording to edit masks.'
  if (masks.length)
    return 'Drag a mask to move it or its edge to resize it. Or select one and use the arrow keys, with Shift to resize.'
  return 'Black out fixed areas before recording. Masks stay in place when content moves.'
}

export function MaskPanel({ controller, state }: Props) {
  const {
    masks,
    selected,
    drawing,
    mode,
    phase,
    applying,
    native,
    sourceName,
  } = state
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
          <div className="mask" key={index}>
            <button
              className="select"
              aria-pressed={selected === index}
              // Stay focusable while the GPU applies a keyboard edit.
              aria-disabled={locked}
              onClick={() => controller.selectMask(index)}
              onKeyDown={(event) => {
                const step = STEPS[event.key]
                if (!step) return
                event.preventDefault()
                if (!locked)
                  void controller.nudgeMask(index, ...step, event.shiftKey)
              }}
            >
              Mask {index + 1}
            </button>
            <button
              className="remove"
              aria-label={`Remove mask ${index + 1}`}
              disabled={locked}
              onClick={() => void controller.removeMask(index)}
            >
              <Trash2 aria-hidden />
            </button>
          </div>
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
