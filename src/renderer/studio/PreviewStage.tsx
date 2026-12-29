import { Eye, Monitor, Play, ShieldCheck } from 'lucide-react'
import { useEffect, useRef, type PointerEvent } from 'react'
import { CANVAS_HEIGHT, CANVAS_WIDTH } from '../../shared/limits'
import { toCanvas } from '../lib/frames'
import type { StudioController, StudioState } from './studio-controller'

const pointerPosition = (event: PointerEvent<HTMLCanvasElement>) =>
  toCanvas(
    { x: event.clientX, y: event.clientY },
    event.currentTarget.getBoundingClientRect(),
  )

const formatTime = (seconds: number) =>
  new Date(seconds * 1000).toISOString().slice(11, 19)

function statusLabel({ phase, mode, seconds }: StudioState): string {
  if (phase === 'warming') return 'STARTING…'
  if (phase === 'recording') return '●  ' + formatTime(seconds)
  return mode === 'covered' ? 'SHIELD ON' : 'PRIVATE'
}

interface Props {
  controller: StudioController
  state: StudioState
  onPick: () => void
}

export function PreviewStage({ controller, state, onPick }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => controller.mount(canvas.current!), [controller])
  const { mode, phase, drawing, native, sourceName } = state
  const recording = phase === 'warming' || phase === 'recording'

  return (
    <>
      <div className="line">
        <Eye aria-hidden />
        {sourceName && native ? 'Windows Graphics Capture' : 'Video preview'}
        <span className="spacer" />
        <small className={recording ? 'red' : ''}>{statusLabel(state)}</small>
      </div>
      <div className="stage">
        <canvas
          ref={canvas}
          width={CANVAS_WIDTH}
          height={CANVAS_HEIGHT}
          role="img"
          aria-label="Private preview of the selected source"
          className={drawing ? 'draw' : ''}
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
        {mode === 'review' && (
          <div className="review">
            Output covered
            <button onClick={() => void controller.resume()}>
              {phase === 'idle' ? 'Show preview' : 'Resume recording'}
            </button>
          </div>
        )}
        {mode !== 'preview' && mode !== 'review' && (
          <EmptyStage controller={controller} state={state} onPick={onPick} />
        )}
      </div>
    </>
  )
}

const HEADINGS = {
  idle: 'Your preview is private',
  loading: 'Opening window…',
  covered: 'Privacy shield on',
}

function EmptyStage({ controller, state, onPick }: Props) {
  const mode = state.mode as keyof typeof HEADINGS
  const busy = state.phase !== 'idle'
  return (
    <div className="empty">
      <div className="emblem">
        <ShieldCheck aria-hidden />
      </div>
      <h2>{HEADINGS[mode]}</h2>
      {mode === 'covered' && (
        <button onClick={() => void controller.review()}>Review window</button>
      )}
      {mode === 'idle' && (
        <p>
          {busy
            ? 'Stop recording to select a new source.'
            : 'Start with a window or try a sample slide.'}
        </p>
      )}
      {mode === 'idle' && !busy && (
        <div className="actions">
          <button className="primary" onClick={onPick}>
            <Monitor aria-hidden />
            Choose window
          </button>
          <button id="demo" onClick={() => void controller.loadDemo()}>
            <Play aria-hidden />
            Try demo
          </button>
        </div>
      )}
    </div>
  )
}
