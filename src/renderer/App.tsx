import { LockKeyhole, Shield, ShieldCheck } from 'lucide-react'
import { useRef, useState, useSyncExternalStore } from 'react'
import { MaskPanel } from './studio/MaskPanel'
import { PreviewStage } from './studio/PreviewStage'
import { RecordingBar } from './studio/RecordingBar'
import { ShortcutHint } from './studio/ShortcutHint'
import { SourcePanel } from './studio/SourcePanel'
import type { StudioController } from './studio/studio-controller'
import { WindowPicker } from './studio/WindowPicker'

export function App({ controller }: { controller: StudioController }) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
  )
  const dialog = useRef<HTMLDialogElement>(null)
  /** Null while the list is loading. */
  const [windows, setWindows] = useState<string[] | null>(null)

  const pick = async () => {
    setWindows(null)
    dialog.current?.showModal()
    try {
      setWindows(await controller.listWindows())
    } catch {
      dialog.current?.close()
      controller.notify(
        'Cannot list windows. Check Windows capture permissions.',
      )
    }
  }

  return (
    <main>
      <header>
        <div className="brand">
          <ShieldCheck aria-hidden />
          VopiShield
        </div>
        <small>ALPHA</small>
        <span className="spacer" />
        <span role="status">
          {state.online
            ? 'Native guard online'
            : 'Guard offline · recording disabled'}
        </span>
        <LockKeyhole aria-hidden />
        Local only
      </header>
      <section className="title">
        <div>
          <h1>Privacy studio</h1>
          <p>Choose a window, hide sensitive details and record locally.</p>
        </div>
        <button
          id="shield"
          className="danger"
          onClick={() => controller.hide()}
        >
          <Shield aria-hidden /> Shield now{' '}
          {state.shortcut && <kbd>Ctrl Shift F9</kbd>}
        </button>
      </section>
      <div className="grid">
        <article>
          <PreviewStage
            controller={controller}
            state={state}
            onPick={() => void pick()}
          />
          <RecordingBar controller={controller} state={state} />
        </article>
        <aside>
          <SourcePanel
            controller={controller}
            state={state}
            onPick={() => void pick()}
          />
          <MaskPanel controller={controller} state={state} />
          <ShortcutHint available={state.shortcut} />
        </aside>
      </div>
      <p role="status">{state.notice}</p>
      <WindowPicker
        ref={dialog}
        windows={windows}
        onSelect={(index, name) => {
          dialog.current?.close()
          void controller.loadWindow(index, name)
        }}
      />
    </main>
  )
}
