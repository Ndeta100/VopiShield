import {
  AppWindow,
  PanelTop,
  ChevronDown,
  Shield,
  SquareDashed,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { MAX_MASKS } from '../../shared/limits'
import { canEditMasks } from './MaskPanel'
import {
  isBusy,
  isSourceLocked,
  type StudioController,
  type StudioState,
} from './studio-controller'

interface Props {
  controller: StudioController
  state: StudioState
  /** The icon of the selected window. */
  icon: string | null
  onPick: () => void
}

/** Everything needed to make a recording, in the order it is used. */
export function Dock({ controller, state, icon, onPick }: Props) {
  const { sourceName, mode, masks, native, settings } = state
  const locked = isSourceLocked(state)
  const { audio } = settings
  const browser = state.page !== 'none'
  const { browser: tabsHidden } = state.hiding
  return (
    <div className="dock glass">
      <div className="dock-side">
        <button
          className="source"
          disabled={locked || mode === 'loading'}
          onClick={onPick}
        >
          {icon ? <img src={icon} alt="" /> : <AppWindow aria-hidden />}
          <span>{sourceName || 'Select a window'}</span>
          <ChevronDown aria-hidden />
        </button>
        {sourceName && !locked && (
          <button
            className="icon"
            aria-label="Disconnect this window"
            title="Disconnect"
            onClick={() => controller.disconnect()}
          >
            <X aria-hidden />
          </button>
        )}
      </div>
      <div className="dock-main">
        <button
          id="mask"
          className="tool"
          disabled={!canEditMasks(state) || masks.length >= MAX_MASKS}
          onClick={() => void controller.addMask()}
        >
          <SquareDashed aria-hidden />
          Hide an area
        </button>
        {browser && (
          <button
            id="tabs"
            className="tool"
            aria-pressed={tabsHidden}
            title="Hides the tabs, address, bookmarks and side panels."
            onClick={() => controller.updateHiding({ browser: !tabsHidden })}
          >
            <PanelTop aria-hidden />
            {tabsHidden ? 'Tabs hidden' : 'Hide tabs'}
          </button>
        )}
        <RecordButton controller={controller} state={state} />
        <button
          id="video-audio"
          className="tool"
          aria-pressed={audio}
          title="Records the sound of this app. Never your microphone."
          disabled={!native || isBusy(state)}
          onClick={() => controller.updateSettings({ audio: !audio })}
        >
          {audio ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />}
          {audio ? 'Sound on' : 'Sound off'}
        </button>
      </div>
      <div className="dock-side end">
        <button
          id="shield"
          className="shield"
          title={
            state.shortcut
              ? 'Blacks out the video. Ctrl + Shift + F9 works everywhere.'
              : 'Blacks out the video.'
          }
          onClick={() => controller.hide()}
        >
          <Shield aria-hidden />
          Shield now
        </button>
      </div>
    </div>
  )
}

const LABELS = {
  idle: 'Record',
  starting: 'Please wait…',
  warming: 'Stop startup',
  recording: 'Stop recording',
  saving: 'Saving…',
}

function RecordButton({
  controller,
  state,
}: Pick<Props, 'controller' | 'state'>) {
  const { mode, phase, online, applying } = state
  const running = phase === 'warming' || phase === 'recording'
  const ready = online && mode === 'preview' && !applying
  return (
    <button
      id="record"
      className={running ? 'record running' : 'record'}
      disabled={phase === 'idle' ? !ready : !running}
      onClick={() =>
        void (running
          ? controller.stopRecording()
          : controller.startRecording())
      }
    >
      <i aria-hidden />
      {LABELS[phase]}
    </button>
  )
}
