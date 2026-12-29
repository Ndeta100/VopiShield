import { ShieldCheck } from 'lucide-react'
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { INITIAL_ASSISTANT } from '../shared/assistant'
import type { WindowChoice } from '../shared/ipc'
import { useAppearance } from './lib/appearance'
import { runTool } from './studio/assistant-tools'
import { AssistantPanel } from './studio/AssistantPanel'
import { CoverPanel } from './studio/CoverPanel'
import { Dock } from './studio/Dock'
import { HidingPanel } from './studio/HidingPanel'
import { MaskPanel } from './studio/MaskPanel'
import { PreviewStage } from './studio/PreviewStage'
import { SettingsPanel } from './studio/SettingsPanel'
import { SharePanel } from './studio/SharePanel'
import { isSharing, type StudioController } from './studio/studio-controller'
import { StatusBadges } from './studio/StatusBadges'
import { Toast } from './studio/Toast'
import { TrimDialog } from './studio/TrimDialog'
import { WindowPicker } from './studio/WindowPicker'

const TABS = [
  { id: 'areas', label: 'Privacy' },
  { id: 'share', label: 'Share' },
  { id: 'assistant', label: 'Assistant' },
  { id: 'settings', label: 'Settings' },
] as const
type Tab = (typeof TABS)[number]['id']

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLInputElement ||
  target instanceof HTMLTextAreaElement ||
  target instanceof HTMLSelectElement

export function App({ controller }: { controller: StudioController }) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
  )
  const [appearance, setAppearance] = useAppearance()
  const [tab, setTab] = useState<Tab>('areas')
  const dialog = useRef<HTMLDialogElement>(null)
  const [trimmer, setTrimmer] = useState(false)
  /** Null while the list is loading. */
  const [windows, setWindows] = useState<WindowChoice[] | null>(null)
  const [assistant, setAssistant] = useState(INITIAL_ASSISTANT)
  const [icon, setIcon] = useState<string | null>(null)

  useEffect(() => {
    const onKeyDown = ({ key, target }: KeyboardEvent) => {
      const { selected } = controller.getSnapshot()
      if (key === 'Delete' && selected !== null && !isTyping(target))
        void controller.removeMask(selected)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [controller])

  useEffect(() => {
    const { shield } = window
    void shield.assistant().then(setAssistant)
    const offAssistant = shield.onAssistant(setAssistant)
    const offTool = shield.onTool((id, call) => {
      runTool(controller, call).then(
        (text) => shield.done(id, text),
        () => shield.done(id, 'Not done: something went wrong.'),
      )
    })
    return () => {
      offAssistant()
      offTool()
    }
  }, [controller])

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

  const panels: Record<Tab, ReactNode> = {
    areas: (
      <>
        <HidingPanel controller={controller} state={state} />
        <MaskPanel controller={controller} state={state} />
        <CoverPanel controller={controller} state={state} />
      </>
    ),
    share: <SharePanel controller={controller} state={state} />,
    assistant: (
      <AssistantPanel
        state={assistant}
        act={(action) => void window.shield.act(action)}
      />
    ),
    settings: (
      <SettingsPanel
        controller={controller}
        state={state}
        appearance={appearance}
        onAppearance={setAppearance}
      />
    ),
  }
  return (
    <main>
      <header>
        <div className="brand">
          <ShieldCheck aria-hidden />
          VopiShield
        </div>
        <span
          role="status"
          className={state.online ? 'guard' : 'guard offline'}
          title="Your screen and your videos stay on this computer."
        >
          {state.online ? 'Protected' : 'Guard offline · output disabled'}
        </span>
        <StatusBadges state={state} />
      </header>
      <div className="workspace">
        <section>
          <PreviewStage
            controller={controller}
            state={state}
            onPick={() => void pick()}
          />
          <Dock
            controller={controller}
            state={state}
            icon={state.native ? icon : null}
            onPick={() => void pick()}
          />
        </section>
        <aside className="glass">
          <div className="tabs" role="tablist">
            {TABS.map(({ id, label }) => (
              <button
                key={id}
                id={`tab-${id}`}
                role="tab"
                aria-selected={tab === id}
                aria-controls={`panel-${id}`}
                className={id === 'share' && isSharing(state) ? 'on' : ''}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
          {TABS.map(({ id }) => (
            <div
              key={id}
              id={`panel-${id}`}
              className="panel"
              role="tabpanel"
              aria-labelledby={`tab-${id}`}
              hidden={tab !== id}
            >
              {panels[id]}
            </div>
          ))}
        </aside>
      </div>
      <Toast
        controller={controller}
        state={state}
        onTrim={() => setTrimmer(true)}
      />
      {trimmer && (
        <TrimDialog
          controller={controller}
          state={state}
          onClose={() => setTrimmer(false)}
        />
      )}
      <WindowPicker
        ref={dialog}
        windows={windows}
        onSelect={(index, choice) => {
          dialog.current?.close()
          setIcon(choice.icon)
          void controller.loadWindow(index, choice.name)
        }}
      />
    </main>
  )
}
