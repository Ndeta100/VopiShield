import { Eye, Monitor, Play, ShieldCheck } from 'lucide-react'
import { useEffect, useRef, type PointerEvent } from 'react'
import { CANVAS_HEIGHT, CANVAS_WIDTH } from '../../shared/limits'
import { toCanvas } from '../lib/frames'
import { canEditMasks } from './MaskPanel'
import {
  isBusy,
  isSharing,
  isSourceLocked,
  type StudioController,
  type StudioState,
} from './studio-controller'

const pointerPosition = (event: PointerEvent<HTMLCanvasElement>) =>
  toCanvas(
    { x: event.clientX, y: event.clientY },
    event.currentTarget.getBoundingClientRect(),
  )

const formatTime = (seconds: number) =>
  new Date(seconds * 1000).toISOString().slice(11, 19)

function statusLabel(state: StudioState): string {
  const { phase, mode, seconds } = state
  if (phase === 'warming') return 'STARTING…'
  if (phase === 'recording') return '●  ' + formatTime(seconds)
  if (mode === 'covered') return 'SHIELD ON'
  return isSharing(state) && mode === 'preview' ? '●  SHARING' : 'PRIVATE'
}

interface Props {
  controller: StudioController
  state: StudioState
  onPick: () => void
}

export function PreviewStage({ controller, state, onPick }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => controller.mount(canvas.current!), [controller])
  const { mode, phase, masks } = state
  const editable = canEditMasks(state)
  const visible =
    phase === 'warming' ||
    phase === 'recording' ||
    (isSharing(state) && mode === 'preview')

  return (
    <>
      <div className="line">
        <Eye aria-hidden />
        Preview
        <span className="spacer" />
        <small className={visible ? 'red' : ''}>{statusLabel(state)}</small>
      </div>
      <div className="stage">
        <canvas
          ref={canvas}
          width={CANVAS_WIDTH}
          height={CANVAS_HEIGHT}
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
        {editable && !masks.length && (
          <p className="tip">Drag over anything you want to hide</p>
        )}
        {mode === 'review' && (
          <div className="review">
            Output covered
            <button onClick={() => void controller.resume()}>
              {isBusy(state) ? 'Resume output' : 'Show preview'}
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
  const busy = isSourceLocked(state)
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
            ? 'Stop recording to choose another window.'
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
