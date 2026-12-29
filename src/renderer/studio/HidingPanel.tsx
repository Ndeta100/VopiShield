import { CreditCard, KeyRound, Mail, PanelTop, X } from 'lucide-react'
import { useState } from 'react'
import { hidingSchema } from '../../shared/schemas'
import type { StudioController, StudioState } from './studio-controller'

const KINDS = [
  { id: 'emails', label: 'Email addresses', Icon: Mail },
  { id: 'cards', label: 'Card numbers', Icon: CreditCard },
  { id: 'keys', label: 'Passwords and keys', Icon: KeyRound },
  { id: 'browser', label: 'Browser tabs', Icon: PanelTop },
] as const

function hint({ native, hidden, page }: StudioState): string {
  if (page === 'missing')
    return 'Looking for the page in this browser. Everything stays hidden until it is found.'
  if (hidden === null)
    return 'Windows cannot read text on this computer yet. Add English under Windows Settings, Language, or draw areas by hand.'
  if (!native) return 'Found and blacked out for you, also while you scroll.'
  if (!hidden) return 'Watching this window. Nothing private found right now.'
  return 'Private text found. It is blacked out in your video.'
}

interface Props {
  controller: StudioController
  state: StudioState
}

export function HidingPanel({ controller, state }: Props) {
  const { hiding } = state
  const [draft, setDraft] = useState('')
  const words = [...hiding.words, draft.trim()]
  const valid = hidingSchema.safeParse({ ...hiding, words }).success
  const add = () => {
    if (!valid) return
    controller.updateHiding({ words: [...new Set(words)] })
    setDraft('')
  }
  return (
    <div className="hiding">
      <h2>Hide automatically</h2>
      <p role="status" className={state.hidden === null ? 'warning' : ''}>
        {hint(state)}
      </p>
      <div className="group">
        {KINDS.map(({ id, label, Icon }) => (
          <label className="switch" key={id}>
            <i className="dot">
              <Icon aria-hidden />
            </i>
            {label}
            <input
              type="checkbox"
              role="switch"
              checked={hiding[id]}
              onChange={({ target }) =>
                controller.updateHiding({ [id]: target.checked })
              }
            />
          </label>
        ))}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          add()
        }}
      >
        <input
          type="text"
          aria-label="Name or word to hide"
          placeholder="Hide a name or word…"
          maxLength={64}
          value={draft}
          onChange={({ target }) => setDraft(target.value)}
        />
        <button type="submit" disabled={!valid}>
          Add
        </button>
      </form>
      {hiding.words.length > 0 && (
        <ul className="words">
          {hiding.words.map((word) => (
            <li key={word}>
              {word}
              <button
                aria-label={`Stop hiding ${word}`}
                onClick={() =>
                  controller.updateHiding({
                    words: hiding.words.filter((other) => other !== word),
                  })
                }
              >
                <X aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
