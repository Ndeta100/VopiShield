import {
  Cast,
  ShieldCheck,
  SlidersHorizontal,
  SquareDashed,
} from 'lucide-react'
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import type { WindowChoice } from '../shared/ipc'
import { useAppearance } from './lib/appearance'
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
import { WindowPicker } from './studio/WindowPicker'

const TABS = [
  { id: 'areas', label: 'Areas', Icon: SquareDashed },
  { id: 'share', label: 'Share', Icon: Cast },
  { id: 'settings', label: 'Settings', Icon: SlidersHorizontal },
] as const
type Tab = (typeof TABS)[number]['id']

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLInputElement || target instanceof HTMLSelectElement

export function App({ controller }: { controller: StudioController }) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
  )
  const [appearance, setAppearance] = useAppearance()
  const [tab, setTab] = useState<Tab>('areas')
  const dialog = useRef<HTMLDialogElement>(null)
  /** Null while the list is loading. */
  const [windows, setWindows] = useState<WindowChoice[] | null>(null)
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
          title="Everything stays on this computer."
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
            {TABS.map(({ id, label, Icon }) => (
              <button
                key={id}
                id={`tab-${id}`}
                role="tab"
                aria-selected={tab === id}
                aria-controls={`panel-${id}`}
                className={id === 'share' && isSharing(state) ? 'on' : ''}
                onClick={() => setTab(id)}
              >
                <Icon aria-hidden />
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
      <Toast controller={controller} state={state} />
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
