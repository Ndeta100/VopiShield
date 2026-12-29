import { AppWindow, Play, ShieldCheck, Trash2 } from 'lucide-react'
import { useEffect, useRef, type PointerEvent } from 'react'
import { CANVAS_HEIGHT, CANVAS_WIDTH } from '../../shared/limits'
import { toCanvas } from '../lib/frames'
import { canEditMasks } from './MaskPanel'
import {
  isBusy,
  isSourceLocked,
  type StudioController,
  type StudioState,
} from './studio-controller'

const pointerPosition = (event: PointerEvent<HTMLCanvasElement>) =>
  toCanvas(
    { x: event.clientX, y: event.clientY },
    event.currentTarget.getBoundingClientRect(),
  )

interface Props {
  controller: StudioController
  state: StudioState
  onPick: () => void
}

export function PreviewStage({ controller, state, onPick }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => controller.mount(canvas.current!), [controller])
  const { mode, masks, selected } = state
  const editable = canEditMasks(state)
  const shown = mode === 'preview' || mode === 'review'
  const mask = editable && selected !== null ? masks[selected] : undefined

  return (
    <div className="stage-area">
      <div className="stage glass">
        <canvas
          ref={canvas}
          // Twice the logical size, so the preview is sharp on any screen.
          width={CANVAS_WIDTH * 2}
          height={CANVAS_HEIGHT * 2}
          role="img"
          aria-label="Private preview of the selected source"
          className={editable ? 'draw' : ''}
          onPointerDown={(event) => {
            if (controller.startMask(pointerPosition(event)))
              event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerMove={(event) => controller.moveMask(pointerPosition(event))}
          onPointerCancel={() => controller.cancelMask()}
          onPointerUp={(event) =>
            void controller.finishMask(pointerPosition(event))
          }
        />
        {mask && (
          <button
            className="icon unmask"
            aria-label="Remove this area"
            title="Remove (Delete)"
            style={{
              left: `${((mask.x + mask.w) / CANVAS_WIDTH) * 100}%`,
              top: `${(mask.y / CANVAS_HEIGHT) * 100}%`,
            }}
            onClick={() => void controller.removeMask(selected!)}
          >
            <Trash2 aria-hidden />
          </button>
        )}
        {editable && !masks.length && !state.minimized && (
          <p className="tip">Drag over anything you want to hide</p>
        )}
        {shown && state.minimized && (
          <p className="tip">
            The window is minimized. Your video is dark until it is back.
          </p>
        )}
        {mode === 'review' && (
          <div className="review glass">
            Only you can see this
            <button
              className="primary"
              onClick={() => void controller.resume()}
            >
              {isBusy(state) ? 'Resume output' : 'Show preview'}
            </button>
          </div>
        )}
        {!shown && (
          <EmptyStage controller={controller} state={state} onPick={onPick} />
        )}
      </div>
    </div>
  )
}

const HEADINGS = {
  idle: 'Record a window, not your secrets',
  loading: 'Opening window…',
  covered: 'Privacy shield on',
}
const STEPS = ['Choose a window', 'Drag over what to hide', 'Record']

function EmptyStage({ controller, state, onPick }: Props) {
  const mode = state.mode as keyof typeof HEADINGS
  const busy = isSourceLocked(state)
  const start = mode === 'idle' && !busy
  return (
    <div className="empty">
      <div className="emblem">
        <ShieldCheck aria-hidden />
      </div>
      <h1>{HEADINGS[mode]}</h1>
      {mode === 'covered' && (
        <>
          <p>Your video is blacked out until you resume.</p>
          <button className="primary" onClick={() => void controller.review()}>
            Review window
          </button>
        </>
      )}
      {mode === 'idle' && busy && (
        <p>Stop recording to choose another window.</p>
      )}
      {start && (
        <>
          <ol className="steps">
            {STEPS.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <div className="actions">
            <button className="primary" onClick={onPick}>
              <AppWindow aria-hidden />
              Choose window
            </button>
            <button id="demo" onClick={() => void controller.loadDemo()}>
              <Play aria-hidden />
              Try a sample
            </button>
          </div>
        </>
      )}
    </div>
  )
}
