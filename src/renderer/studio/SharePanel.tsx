import { Cast } from 'lucide-react'
import { useEffect } from 'react'
import type { ShareTarget } from '../../shared/schemas'
import { isBrowser } from '../lib/browsers'
import {
  isSharing,
  type StudioController,
  type StudioState,
} from './studio-controller'

interface Props {
  controller: StudioController
  state: StudioState
}

const SHARES: { target: ShareTarget; label: string; help: string }[] = [
  {
    target: 'live',
    label: 'Live window',
    help: 'Share “VopiShield Live Output” in OBS, Zoom, Teams or Discord.',
  },
  {
    target: 'camera',
    label: 'Camera',
    help: 'Choose “VopiShield Camera” in your video app.',
  },
  {
    target: 'sound',
    label: 'Sound',
    help: 'Plays the app on a second device, such as a virtual cable.',
  },
]
const ACTIONS = {
  off: 'Start',
  starting: 'Starting…',
  on: 'Stop',
  stopping: 'Stopping…',
}

export function SharePanel({ controller, state }: Props) {
  const { mode, online, applying, phase, shares, speakers, speaker } = state
  useEffect(() => void controller.loadSpeakers(), [controller])
  const starting =
    phase === 'starting' || Object.values(shares).includes('starting')
  const canStart = online && mode === 'preview' && !applying && !starting
  const usesSound = state.settings.audio || speaker !== null

  return (
    <article>
      <details className="sharing" open={isSharing(state) || undefined}>
        <summary className="line">
          <Cast aria-hidden />
          Share live (optional)
        </summary>
        {SHARES.map(({ target, label, help }) => {
          const share = shares[target]
          const ready = canStart && (target !== 'sound' || speaker !== null)
          return (
            <div className="share" key={target}>
              <div>
                <strong>{label}</strong>
                <p id={`${target}-help`}>{help}</p>
                {target === 'sound' && (
                  <select
                    aria-label="Playback device for shared sound"
                    value={speaker ?? ''}
                    disabled={share !== 'off'}
                    onFocus={() => void controller.loadSpeakers()}
                    onChange={({ target: { value } }) =>
                      controller.chooseSpeaker(value === '' ? null : +value)
                    }
                  >
                    <option value="">
                      {speakers.length ? 'Choose a device' : 'No second device'}
                    </option>
                    {speakers.map((name, index) => (
                      <option key={index} value={index}>
                        {name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <button
                id={target}
                className={share === 'on' ? 'danger' : ''}
                aria-label={`${ACTIONS[share]} ${label.toLowerCase()}`}
                aria-describedby={`${target}-help`}
                disabled={share === 'off' ? !ready : share !== 'on'}
                onClick={() =>
                  void (share === 'on'
                    ? controller.stopShare(target)
                    : controller.startShare(target))
                }
              >
                {ACTIONS[share]}
              </button>
            </div>
          )
        })}
        {usesSound && isBrowser(state.sourceName) && (
          <p className="warning" role="note">
            Browser sound includes your other tabs. Close them, or open this
            page in a different browser.
          </p>
        )}
      </details>
    </article>
  )
}
