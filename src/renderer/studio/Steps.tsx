import type { StudioState } from './studio-controller'

const STEPS = ['Choose a window', 'Drag over anything to hide', 'Record']

export function Steps({ state }: { state: StudioState }) {
  const { mode, masks, phase } = state
  const chosen = mode !== 'idle' && mode !== 'loading'
  const current = phase !== 'idle' ? 2 : !chosen ? 0 : masks.length ? 2 : 1
  return (
    <ol className="steps">
      {STEPS.map((step, index) => (
        <li key={step} aria-current={index === current ? 'step' : undefined}>
          {step}
        </li>
      ))}
    </ol>
  )
}
