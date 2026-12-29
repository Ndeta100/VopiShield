import { ArrowUp, Check, LogOut, Plus, RotateCcw, Square } from 'lucide-react'
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import logo from '../assets/chatgpt-logo-white.svg'
import {
  MAX_MESSAGE_LENGTH,
  type AssistantAction,
  type AssistantState,
} from '../../shared/assistant'

const IDEAS = [
  'Hide my name in this recording',
  'I am recording my browser, make it safe',
  'Use a frosted look for everything hidden',
]

interface Props {
  state: AssistantState
  act: (action: AssistantAction) => void
}

export function AssistantPanel({ state, act }: Props) {
  return state.account === 'in' ? (
    <Chat state={state} act={act} />
  ) : (
    <Welcome state={state} act={act} />
  )
}

function Welcome({ state, act }: Props) {
  const waiting = state.account === 'waiting'
  return (
    <>
      <h2>Just say what to hide</h2>
      <p>
        An assistant sets up VopiShield for you, with the AI plan you already
        have.
      </p>
      <Problems state={state} />
      <Card title="ChatGPT" note="Works right here. Needs Plus or Pro.">
        {waiting ? (
          <>
            <p role="status">Finish signing in in your browser.</p>
            <button onClick={() => act({ type: 'cancel' })}>Cancel</button>
          </>
        ) : (
          <button id="chatgpt" onClick={() => act({ type: 'sign-in' })}>
            <img src={logo} alt="" />
            Continue with ChatGPT
          </button>
        )}
        {!waiting && state.email && (
          <>
            <p className="as">Last used: {state.email}</p>
            <button onClick={() => act({ type: 'sign-in-other' })}>
              Use a different account
            </button>
          </>
        )}
      </Card>
      <OtherApps state={state} act={act} />
      <Privacy />
    </>
  )
}

function Chat({ state, act }: Props) {
  const { messages, busy, email, welcome } = state
  const [draft, setDraft] = useState('')
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Returns a promise in new versions of Chromium, which is no clean-up.
    void end.current?.scrollIntoView({ block: 'end' })
  }, [messages])
  const text = draft.trim()
  const send = (message = text) => {
    if (!message || busy) return
    act({ type: 'send', text: message })
    setDraft('')
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.shiftKey) return
    event.preventDefault()
    send()
  }
  return (
    <div className="chat">
      <div className="chat-log" role="log" aria-live="polite">
        {welcome && (
          <Card
            title="You're using your ChatGPT plan"
            note="Requests in VopiShield use the plan you pay for. You can set a limit in the ChatGPT settings."
          >
            <button className="primary" onClick={() => act({ type: 'got-it' })}>
              Got it
            </button>
          </Card>
        )}
        {!messages.length && (
          <>
            <h2>What should stay private?</h2>
            {IDEAS.map((idea) => (
              <button className="idea" key={idea} onClick={() => send(idea)}>
                {idea}
              </button>
            ))}
            <Privacy />
            <OtherApps state={state} act={act} />
          </>
        )}
        {messages.map(({ role, text }, index) =>
          role === 'limit' ? (
            <Card title="Usage limit reached" note={text} key={index}>
              <button
                className="primary"
                onClick={() => act({ type: 'usage' })}
              >
                Manage usage
              </button>
            </Card>
          ) : (
            <p className={`message ${role}`} key={index}>
              {text}
            </p>
          ),
        )}
        {busy && messages.at(-1)?.role === 'user' && (
          <p className="message assistant typing" aria-label="Thinking">
            <i />
            <i />
            <i />
          </p>
        )}
        <div ref={end} />
      </div>
      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault()
          send()
        }}
      >
        <textarea
          id="ask"
          rows={2}
          aria-label="Message to the assistant"
          placeholder="Hide my name, John Smith…"
          maxLength={MAX_MESSAGE_LENGTH}
          value={draft}
          onChange={({ target }) => setDraft(target.value)}
          onKeyDown={onKeyDown}
        />
        {busy ? (
          <button
            type="button"
            className="icon"
            aria-label="Stop answering"
            onClick={() => act({ type: 'stop' })}
          >
            <Square aria-hidden />
          </button>
        ) : (
          <button className="icon primary" aria-label="Send" disabled={!text}>
            <ArrowUp aria-hidden />
          </button>
        )}
      </form>
      <div className="chat-foot">
        <span title={email}>Using ChatGPT plan</span>
        <button onClick={() => act({ type: 'usage' })}>Manage usage</button>
        {messages.length > 0 && (
          <button
            aria-label="Start again"
            title="Start again"
            onClick={() => act({ type: 'clear' })}
          >
            <RotateCcw aria-hidden />
          </button>
        )}
        <button
          id="sign-out"
          aria-label="Sign out of ChatGPT"
          title="Sign out of ChatGPT"
          onClick={() => act({ type: 'sign-out' })}
        >
          <LogOut aria-hidden />
        </button>
      </div>
    </div>
  )
}

/** Claude does not allow other apps to use its plans, so it comes to us. */
function OtherApps({ state: { bridge }, act }: Props) {
  return (
    <Card
      title="Claude"
      note="Your own Claude app controls VopiShield, on the plan you have there."
    >
      <button id="claude" onClick={() => act({ type: 'connect-claude' })}>
        {bridge ? <Check aria-hidden /> : <Plus aria-hidden />}
        {bridge ? 'Add to Claude again' : 'Add to Claude'}
      </button>
      <label className="switch">
        Other AI apps
        <input
          type="checkbox"
          role="switch"
          checked={bridge}
          onChange={({ target }) => act({ type: 'bridge', on: target.checked })}
        />
      </label>
    </Card>
  )
}

const Privacy = () => (
  <p className="note">
    The AI service receives what you type and the VopiShield settings. It never
    receives your screen, your videos, window titles or your hidden words. It
    can hide more, but never show what is hidden.
  </p>
)

const Problems = ({ state }: Pick<Props, 'state'>) =>
  state.messages
    .filter(({ role }) => role === 'error')
    .map(({ text }, index) => (
      <p className="warning" role="alert" key={index}>
        {text}
      </p>
    ))

function Card(props: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="card">
      <strong>{props.title}</strong>
      <p>{props.note}</p>
      {props.children}
    </section>
  )
}
