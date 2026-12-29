import { Trash2 } from 'lucide-react'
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

function hint({ applying, masks }: StudioState): string {
  if (applying) return 'Applying…'
  if (masks.length >= MAX_MASKS)
    return `${MAX_MASKS} areas in use. Remove one to add another.`
  if (masks.length)
    return 'Drag an area to move it, or an edge to resize it. Areas stay in place when the page scrolls.'
  return 'Nothing is hidden yet. Drag over the preview to black something out, also while recording.'
}

/** True when the source is visible here and no mask update is in flight. */
export const canEditMasks = ({ mode, applying }: StudioState): boolean =>
  (mode === 'preview' || mode === 'review') && !applying

export function MaskPanel({ controller, state }: Props) {
  const { masks, selected } = state
  const locked = !canEditMasks(state)
  return (
    <>
      <h2>Hidden areas</h2>
      <p>{hint(state)}</p>
      <div className="list">
        {masks.map((_, index) => (
          <div className="mask" key={index}>
            <button
              className="select"
              aria-pressed={selected === index}
              title="Arrow keys move it. Shift and arrow keys resize it."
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
              Area {index + 1}
            </button>
            <button
              className="remove"
              aria-label={`Show area ${index + 1} again`}
              disabled={locked}
              onClick={() => void controller.removeMask(index)}
            >
              <Trash2 aria-hidden />
            </button>
          </div>
        ))}
      </div>
    </>
  )
}
