import { LockKeyhole, Shield, ShieldCheck } from 'lucide-react'
import { useRef, useState, useSyncExternalStore } from 'react'
import { MaskPanel } from './studio/MaskPanel'
import { PreviewStage } from './studio/PreviewStage'
import { RecordingBar } from './studio/RecordingBar'
import { SharePanel } from './studio/SharePanel'
import { ShortcutHint } from './studio/ShortcutHint'
import { SourcePanel } from './studio/SourcePanel'
import {
  isBusy,
  isSharing,
  type StudioController,
} from './studio/studio-controller'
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
            : 'Guard offline · output disabled'}
        </span>
        <LockKeyhole aria-hidden />
        Local only
        <button
          className="link"
          disabled={isBusy(state)}
          onClick={() => void controller.checkForUpdate()}
        >
          Check for updates
        </button>
      </header>
      <section className="title">
        <div>
          <h1>Privacy studio</h1>
          <p>Choose a window, hide sensitive details, then record or share.</p>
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
          {(state.native || isSharing(state)) && (
            <SharePanel controller={controller} state={state} />
          )}
          <MaskPanel controller={controller} state={state} />
          <ShortcutHint available={state.shortcut} />
        </aside>
      </div>
      <div className="notice">
        <p role="status">{state.notice}</p>
        {state.saved && state.phase === 'idle' && (
          <>
            <button onClick={() => void controller.revealRecording()}>
              Show in folder
            </button>
            <button onClick={() => void controller.discardRecording()}>
              Delete recording
            </button>
          </>
        )}
      </div>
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
