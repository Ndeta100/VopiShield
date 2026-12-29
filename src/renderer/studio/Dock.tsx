import {
  AppWindow,
  Pause,
  Play,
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
          <span>
            <em>{sourceName ? 'Your video shows' : 'Start here'}</em>
            {sourceName || 'Choose a window'}
          </span>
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
          className="action"
          disabled={!canEditMasks(state) || masks.length >= MAX_MASKS}
          onClick={() => void controller.addMask()}
        >
          <i>
            <SquareDashed aria-hidden />
          </i>
          Hide area
        </button>
        {browser && (
          <button
            id="tabs"
            className="action"
            aria-pressed={tabsHidden}
            title="Hides the tabs, address, bookmarks and side panels."
            onClick={() => controller.updateHiding({ browser: !tabsHidden })}
          >
            <i>
              <PanelTop aria-hidden />
            </i>
            {tabsHidden ? 'Tabs hidden' : 'Hide tabs'}
          </button>
        )}
        <RecordButton controller={controller} state={state} />
        {state.phase === 'recording' && (
          <button
            id="pause"
            className="action"
            aria-pressed={state.paused}
            title="Leaves a gap in the file. Shared outputs go on."
            onClick={() => void controller.togglePause()}
          >
            <i>{state.paused ? <Play aria-hidden /> : <Pause aria-hidden />}</i>
            {state.paused ? 'Continue' : 'Pause'}
          </button>
        )}
        <button
          id="video-audio"
          className="action"
          aria-pressed={audio}
          title="Records the sound of this app. Never your microphone."
          disabled={!native || isBusy(state)}
          onClick={() => controller.updateSettings({ audio: !audio })}
        >
          <i>{audio ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />}</i>
          {audio ? 'Sound on' : 'Sound off'}
        </button>
      </div>
      <div className="dock-side end">
        <button
          id="shield"
          className="action shield"
          title={
            state.shortcut
              ? 'Blacks out the video. Ctrl + Shift + F9 works everywhere.'
              : 'Blacks out the video.'
          }
          onClick={() => controller.hide()}
        >
          <i>
            <Shield aria-hidden />
          </i>
          Shield now
        </button>
      </div>
    </div>
  )
}

const LABELS = {
  idle: 'Record',
  starting: 'Please wait…',
  warming: 'Cancel',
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
      className={running ? 'action record running' : 'action record'}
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
