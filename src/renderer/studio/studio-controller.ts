import type {
  CoverCause,
  CoverReason,
  PageState,
  RecordingInfo,
  ShieldApi,
  WindowChoice,
} from '../../shared/ipc'
import type { Size } from '../../shared/video-plan'
import {
  APPROVAL_TIMEOUT_MS,
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  MAX_MASKS,
} from '../../shared/limits'
import {
  DEFAULT_COVER_STYLE,
  DEFAULT_HIDING,
  DEFAULT_VIDEO_SETTINGS,
  SHARE_TARGETS,
  type CoverStyle,
  type Hiding,
  type Mask,
  type OutputTarget,
  type ShareTarget,
  type VideoSettings,
} from '../../shared/schemas'
import {
  box,
  drawCover,
  drawMasks,
  drawOutline,
  drawPractice,
  paint,
  type Point,
} from '../lib/frames'
import {
  loadHiding,
  loadSettings,
  loadStyle,
  saveHiding,
  saveSettings,
  saveStyle,
} from '../lib/settings-storage'
import { DemoRecorder } from './demo-recorder'
import { adjust, grab, MIN_MASK_SIZE, nudge, type Grip } from './mask-geometry'

/**
 * idle: no source. loading: waiting for the first frame. preview: approved
 * for output. covered: shield on. review: private preview, output covered.
 */
export type Mode = 'idle' | 'loading' | 'preview' | 'covered' | 'review'
export type SharePhase = 'off' | 'starting' | 'on' | 'stopping'
export type RecordPhase =
  'idle' | 'starting' | 'warming' | 'recording' | 'saving'

export interface StudioState {
  mode: Mode
  phase: RecordPhase
  sourceName: string
  /** The window in real pixels. */
  sourceSize: Size | null
  native: boolean
  masks: readonly Mask[]
  /** Index of the mask being edited. */
  selected: number | null
  /** A GPU mask update is in flight. */
  applying: boolean
  online: boolean
  shortcut: boolean
  settings: VideoSettings
  /** What is found and hidden without drawing an area. */
  hiding: Hiding
  /** Texts hidden now. Null when Windows cannot read text. */
  hidden: number | null
  /** How everything hidden looks. */
  style: CoverStyle
  /** Whether the window is a browser whose tabs can be hidden. */
  page: PageState
  /** A minimized window has no picture, so the video is dark. */
  minimized: boolean
  /** The file has a gap from now on. Shared outputs go on. */
  paused: boolean
  /** How much of a trimmed copy is done, from 0 to 1. Null when idle. */
  trimming: number | null
  /** Counts finished files, so that the player never shows an old one. */
  files: number
  /** The file being recorded. */
  info: RecordingInfo | null
  shares: Readonly<Record<ShareTarget, SharePhase>>
  /** Playback devices for shared sound, and the chosen index. */
  speakers: readonly string[]
  speaker: number | null
  /** A finished file can be shown or deleted. */
  saved: boolean
  seconds: number
  notice: string
}

export const INITIAL_STATE: StudioState = {
  mode: 'idle',
  phase: 'idle',
  sourceName: '',
  sourceSize: null,
  native: false,
  masks: [],
  selected: null,
  applying: false,
  online: false,
  shortcut: false,
  settings: DEFAULT_VIDEO_SETTINGS,
  hiding: DEFAULT_HIDING,
  hidden: 0,
  style: DEFAULT_COVER_STYLE,
  page: 'none',
  minimized: false,
  paused: false,
  trimming: null,
  files: 0,
  info: null,
  shares: { live: 'off', camera: 'off', sound: 'off' },
  speakers: [],
  speaker: null,
  saved: false,
  seconds: 0,
  notice: '',
}

export const isSharing = ({ shares }: StudioState): boolean =>
  SHARE_TARGETS.some((target) => shares[target] !== 'off')
/** Settings are frozen while any output runs. */
export const isBusy = (state: StudioState): boolean =>
  state.phase !== 'idle' || isSharing(state)

/** A file and its sound belong to one window. Other outputs can switch. */
export const isSourceLocked = ({ phase, shares }: StudioState): boolean =>
  phase !== 'idle' ||
  shares.sound !== 'off' ||
  Object.values(shares).includes('starting')

/** DOM access, injected so the approval logic can be tested without one. */
export interface StudioEnvironment {
  createCanvas(): HTMLCanvasElement
  /** Holds the latest window frame, drawn by the preload script. */
  nativeSurface(): HTMLCanvasElement | null
}

const FRAME_INTERVAL_MS = 1000 / 30
const PULSE_INTERVAL_MS = 50
const CLOCK_INTERVAL_MS = 500

const UPDATE_NOTICES = {
  current: 'You have the latest version.',
  unavailable: 'Updates are only available in the installed app, while idle.',
  failed: 'Could not check for updates. Try again later.',
}
const SHARE_FAILED = {
  live: 'Could not open the live window. Check the preview and try again.',
  camera: 'Could not start the camera. Check the preview and try again.',
  sound: 'Could not play the sound. Choose another device and try again.',
}
const SHARE_ENDED = {
  live: 'Live window closed.',
  camera: 'Camera stopped.',
  sound: 'Shared sound stopped.',
}
const RECOVERY_DELAY_MS = 300
const STALL_WINDOW_MS = 30_000
const MAX_STALLS = 3
const SAVED = 'Recording saved to your chosen file.'
const SHIELD_ON = 'Shield on. Review the window before resuming.'
const WINDOW_LOST = 'The window was closed.'
const WINDOW_RESIZED =
  'The window has a new size. Check your hidden areas, then resume.'
const MASK_FAILED = 'An area could not be hidden.'
const FILE_GONE = 'The recording is no longer available.'
const INTERRUPTED = 'Recording interrupted. The file may be incomplete.'

type Timer = ReturnType<typeof setInterval>

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas unavailable')
  return context
}

/**
 * Drives the dashboard. Output starts covered and every interruption covers it
 * again until the user reviews the source.
 *
 * Each interruption increments #epoch. Async work remembers the epoch it
 * started in and gives up when it has changed, so a late reply can never
 * reopen output.
 */
export class StudioController {
  readonly #api: ShieldApi
  readonly #environment: StudioEnvironment
  readonly #listeners = new Set<() => void>()
  #state: StudioState = INITIAL_STATE

  #preview: HTMLCanvasElement | null = null
  /** The demo recorder films #output. Snapshots wait in #pending. */
  #output!: HTMLCanvasElement
  #pending!: HTMLCanvasElement
  #source: HTMLCanvasElement | null = null

  #epoch = 0
  #session: number | null = null
  #retired = 0
  #armed = false
  #sequence = 0
  #inflight: object | null = null
  #resuming = false
  #edit: object | null = null
  #drag: { start: Point; end: Point; grip: Grip | null } | null = null
  #demo: DemoRecorder | null = null
  /** Only one output may start at a time: starting can wait for a dialog. */
  #starting = false
  /** When output stalled recently. */
  #stalls: number[] = []
  /** Why the current recording is ending early. */
  #endedBy = ''

  #deadline: Timer | undefined
  #pulse: Timer | undefined
  #renderTimer: Timer | undefined
  #coverTimer: Timer | undefined
  #clock: Timer | undefined

  constructor(api: ShieldApi, environment: StudioEnvironment) {
    this.#api = api
    this.#environment = environment
  }

  readonly getSnapshot = (): StudioState => this.#state
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /** Connects the visible canvas. Returns a cleanup function. */
  mount(preview: HTMLCanvasElement): () => void {
    this.#preview = preview
    this.#output = this.#environment.createCanvas()
    this.#pending = this.#environment.createCanvas()
    for (const canvas of [this.#output, this.#pending]) {
      canvas.width = CANVAS_WIDTH
      canvas.height = CANVAS_HEIGHT
    }
    drawCover(context2d(this.#output))
    const hiding = loadHiding()
    const style = loadStyle()
    this.#set({ settings: loadSettings(), hiding, style })
    void this.#api.setStyle(style)
    void this.#api.setHiding(hiding)
    const offHidden = this.#api.onHidden((hidden) => this.#set({ hidden }))
    const offPage = this.#api.onPage((page) => this.#set({ page }))
    const offMinimized = this.#api.onMinimized((minimized) =>
      this.#set({ minimized }),
    )
    const offTrimmed = this.#api.onTrimmed((share) => {
      if (this.#state.trimming !== null) this.#set({ trimming: share })
    })
    this.#api.status().then(
      ({ online, shortcut }) => this.#set({ online, shortcut }),
      () => this.#set({ online: false, shortcut: false }),
    )
    const offLoss = this.#api.onLoss(() => {
      if (this.#state.mode !== 'loading') this.#lost()
    })
    const offEnded = this.#api.onEnded((target) => {
      if (target === 'file') {
        this.hide('Recording stopped.')
        void this.stopRecording()
      } else void this.stopShare(target)
    })
    const offCover = this.#api.onCover((reason, session) =>
      this.#onCover(reason, session),
    )
    return () => {
      offHidden()
      offPage()
      offMinimized()
      offTrimmed()
      offLoss()
      offEnded()
      offCover()
      this.#reset()
    }
  }

  listWindows(): Promise<WindowChoice[]> {
    this.notify('')
    return this.#api.windows()
  }

  notify(notice: string): void {
    this.#set({ notice })
  }

  loadDemo(): Promise<void> {
    return this.#load('Practice slide', () => {
      const canvas = this.#environment.createCanvas()
      canvas.width = CANVAS_WIDTH
      canvas.height = CANVAS_HEIGHT
      drawPractice(context2d(canvas))
      return Promise.resolve(canvas)
    })
  }

  loadWindow(index: number, name: string): Promise<void> {
    return this.#load(
      name,
      async () =>
        (await this.#api.select(index))
          ? this.#environment.nativeSurface()
          : null,
      true,
    )
  }

  disconnect(): void {
    this.#reset()
    this.notify('')
  }

  /** Covers this recording immediately. */
  hide(notice = ''): void {
    this.#invalidate(notice ? 'problem' : 'button')
    this.#drag = null
    drawCover(context2d(this.#output))
    this.#coverPreview()
    if (this.#source) this.#set({ mode: 'covered' })
    else this.#reset()
    this.notify(notice || SHIELD_ON)
  }

  /** Shows a private preview while the output stays covered. */
  async review(): Promise<void> {
    if (!(await this.#prepare())) return
    const active = this.#active
    this.#set({ notice: '', mode: active ? 'review' : 'preview' })
    this.#render()
  }

  async resume(): Promise<void> {
    if (this.#resuming) return
    this.#resuming = true
    try {
      if (this.#active && !(await this.#arm())) return
      this.#set({ notice: '', mode: 'preview' })
      this.#render()
    } finally {
      this.#resuming = false
    }
  }

  updateSettings(change: Partial<VideoSettings>): void {
    if (isBusy(this.#state)) return
    const settings = { ...this.#state.settings, ...change }
    this.#set({ settings })
    saveSettings(settings)
  }

  /** Applies at once, also while recording. */
  updateHiding(change: Partial<Hiding>): void {
    const hiding = { ...this.#state.hiding, ...change }
    this.#set({ hiding })
    saveHiding(hiding)
    void this.#api.setHiding(hiding)
  }

  /** Applies at once, also while recording. */
  updateStyle(change: Partial<CoverStyle>): void {
    const style = { ...this.#state.style, ...change }
    this.#set({ style })
    saveStyle(style)
    void this.#api.setStyle(style)
    this.#render()
  }

  /** Adds a mask in the middle, ready to be moved and resized. */
  async addMask(): Promise<void> {
    await this.#addMask({
      x: CANVAS_WIDTH * 0.375,
      y: CANVAS_HEIGHT * 0.4,
      w: CANVAS_WIDTH * 0.25,
      h: CANVAS_HEIGHT * 0.2,
    })
  }

  /**
   * Starts moving the mask under the pointer, or drawing a new one. Returns
   * true when the pointer should be captured.
   */
  startMask(point: Point): boolean {
    if (!this.#canEditMasks) return false
    const grip = grab(this.#state.masks, point)
    this.#set({ selected: grip?.index ?? null })
    this.#drag = { start: point, end: point, grip }
    return true
  }

  moveMask(point: Point): void {
    if (this.#drag) this.#drag.end = point
  }

  cancelMask(): void {
    this.#drag = null
  }

  async finishMask(point: Point): Promise<void> {
    if (!this.#drag) return
    const { start, grip } = this.#drag
    this.#drag = null
    if (grip) {
      const moved = Math.hypot(point.x - start.x, point.y - start.y)
      if (moved >= 1)
        await this.#replaceMask(grip.index, adjust(grip, start, point))
      return
    }
    const mask = box(start, point)
    if (mask.w >= MIN_MASK_SIZE && mask.h >= MIN_MASK_SIZE)
      await this.#addMask(mask)
  }

  selectMask(index: number): void {
    if (this.#state.masks[index]) this.#set({ selected: index })
  }

  /** Moves or resizes a mask from the keyboard. */
  async nudgeMask(
    index: number,
    dx: number,
    dy: number,
    resize: boolean,
  ): Promise<void> {
    const mask = this.#state.masks[index]
    if (mask) await this.#replaceMask(index, nudge(mask, dx, dy, resize))
  }

  removeMask(index: number): Promise<void> {
    this.#set({ selected: null })
    return this.#applyMasks(this.#state.masks.filter((_, i) => i !== index))
  }

  async startRecording(): Promise<void> {
    const { mode, phase, native, settings } = this.#state
    if (mode !== 'preview' || phase !== 'idle') return
    if (this.#edit || this.#starting) return
    this.#starting = true
    this.#set({ notice: '', phase: 'starting', saved: false, selected: null })
    const epoch = this.#epoch
    let info: RecordingInfo | null = null
    try {
      info = await this.#api.begin(native, settings, 'file', null)
      if (!info) return this.#set({ phase: 'idle' })
      // The user may have covered the source while the save dialog was open.
      if (epoch !== this.#epoch || !(await this.#join()))
        throw new Error('Source changed')
      drawCover(context2d(this.#output))
      if (!native) this.#startDemo()
      this.#set({ info, phase: native ? 'recording' : 'warming' })
      this.#startClock()
      this.#render()
    } catch {
      if (!isSharing(this.#state)) this.#invalidate()
      if (info) await this.#api.finish('file').catch(() => false)
      this.#set({
        info: null,
        phase: 'idle',
        notice: 'Could not start. Choose a new filename and check the preview.',
      })
    } finally {
      this.#starting = false
    }
  }

  /** Starts an output for other apps, next to any that already run. */
  async startShare(target: ShareTarget): Promise<void> {
    const { mode, native, settings, shares, speaker } = this.#state
    if (mode !== 'preview' || !native || shares[target] !== 'off') return
    if (this.#edit || this.#starting) return
    if (target === 'sound' && speaker === null) return
    this.#starting = true
    this.#setShare(target, 'starting')
    this.#set({ notice: '', selected: null })
    const epoch = this.#epoch
    let begun = false
    try {
      begun = !!(await this.#api.begin(
        native,
        settings,
        target,
        target === 'sound' ? speaker : null,
      ))
      if (!begun) return this.#setShare(target, 'off')
      if (epoch !== this.#epoch || !(await this.#join()))
        throw new Error('Source changed')
      this.#setShare(target, 'on')
    } catch {
      if (begun) await this.#api.finish(target).catch(() => false)
      this.#setShare(target, 'off')
      if (!this.#active) this.#invalidate()
      this.notify(SHARE_FAILED[target])
    } finally {
      this.#starting = false
    }
  }

  async stopShare(target: ShareTarget): Promise<void> {
    if (this.#state.shares[target] !== 'on') return
    this.#setShare(target, 'stopping')
    if (this.#isLast(target)) this.#invalidate()
    await this.#api.finish(target).catch(() => false)
    this.#setShare(target, 'off')
    this.notify(SHARE_ENDED[target])
  }

  /** Reads the playback devices again, because they come and go. */
  async loadSpeakers(): Promise<void> {
    const speakers = await this.#api.speakers().catch(() => [])
    const { shares, speaker } = this.#state
    if (shares.sound !== 'off') return
    const name = speaker === null ? null : this.#state.speakers[speaker]
    const kept = speakers.findIndex((one) => one === name)
    this.#set({ speakers, speaker: kept < 0 ? null : kept })
  }

  chooseSpeaker(index: number | null): void {
    if (this.#state.shares.sound === 'off') this.#set({ speaker: index })
  }

  async stopRecording(): Promise<void> {
    const { info, phase } = this.#state
    if (!info || phase === 'saving') return
    if (this.#isLast('file')) this.#invalidate()
    clearInterval(this.#clock)
    this.#set({ phase: 'saving' })
    // The demo reports back through onStopped once its last chunk is flushed.
    if (this.#demo) return this.#demo.stop()
    this.#finished(await this.#api.finish('file').catch(() => false))
  }

  /** Pauses or continues the file. */
  async togglePause(): Promise<void> {
    const { phase, paused } = this.#state
    if (phase !== 'recording') return
    if (this.#demo) this.#demo.pause(!paused)
    else if (!(await this.#api.pause(!paused).catch(() => false))) return
    if (this.#state.phase === 'recording') this.#set({ paused: !paused })
  }

  /** Saves a part of the last file as a new one. Times are in seconds. */
  async trimRecording(from: number, to: number): Promise<boolean> {
    if (this.#state.trimming !== null || !this.#state.saved) return false
    this.#set({ trimming: 0 })
    const ok = await this.#api.trim(from, to).catch(() => false)
    this.#set({
      trimming: null,
      ...(ok && {
        files: this.#state.files + 1,
        notice: 'Trimmed copy saved. The full recording is still there.',
      }),
    })
    return ok
  }

  cancelTrim(): void {
    void this.#api.cancelTrim()
  }

  async playRecording(): Promise<void> {
    if (!(await this.#api.play().catch(() => false))) this.notify(FILE_GONE)
  }

  async revealRecording(): Promise<void> {
    if (!(await this.#api.reveal().catch(() => false))) this.notify(FILE_GONE)
  }

  async discardRecording(): Promise<void> {
    const ok = await this.#api.discard().catch(() => false)
    if (ok)
      this.#set({ saved: false, notice: 'Recording moved to the recycle bin.' })
    else
      this.notify('Could not delete the recording. It may be open elsewhere.')
  }

  async checkForUpdate(): Promise<void> {
    this.notify('Checking for updates…')
    const result = await this.#api
      .update()
      .catch(() => ({ status: 'failed' }) as const)
    this.notify(
      result.status === 'downloaded'
        ? `Version ${result.version} will be installed when you exit.`
        : UPDATE_NOTICES[result.status],
    )
  }

  #set(patch: Partial<StudioState>): void {
    this.#state = { ...this.#state, ...patch }
    for (const listener of this.#listeners) listener()
  }

  #setShare(target: ShareTarget, phase: SharePhase): void {
    this.#set({ shares: { ...this.#state.shares, [target]: phase } })
  }

  /** At least one output is running and follows the approval. */
  get #active(): boolean {
    const { info, shares } = this.#state
    return info !== null || SHARE_TARGETS.some((one) => shares[one] === 'on')
  }

  #isLast(target: OutputTarget): boolean {
    const { info, shares } = this.#state
    return (
      (target === 'file' || info === null) &&
      SHARE_TARGETS.every((one) => one === target || shares[one] !== 'on')
    )
  }

  /** Draws in logical units, whatever the real size of the canvas is. */
  #previewContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
    const context = context2d(canvas)
    const x = canvas.width / CANVAS_WIDTH
    const y = canvas.height / CANVAS_HEIGHT
    context.setTransform(x, 0, 0, y, 0, 0)
    context.imageSmoothingQuality = 'high'
    return context
  }

  #coverPreview(): void {
    if (this.#preview) drawCover(this.#previewContext(this.#preview))
  }

  #finished(ok: boolean): void {
    const saved = this.#endedBy
      ? `${this.#endedBy} The recording stopped and was saved.`
      : SAVED
    this.#endedBy = ''
    this.#set({
      info: null,
      saved: true,
      files: this.#state.files + 1,
      paused: false,
      phase: 'idle',
      seconds: 0,
      notice: ok ? saved : INTERRUPTED,
    })
  }

  /** Withdraws the approval here and in the main process. */
  #invalidate(why: CoverCause = 'change'): void {
    this.#epoch++
    if (this.#session !== null) this.#retired = this.#session
    this.#session = null
    this.#armed = false
    this.#inflight = null
    clearTimeout(this.#deadline)
    clearInterval(this.#pulse)
    this.#api.cover(why).catch(() => {})
  }

  #reset(): void {
    this.#invalidate()
    clearInterval(this.#renderTimer)
    this.#api.disconnect().catch(() => {})
    this.#edit = null
    this.#source = null
    this.#drag = null
    this.#set({
      mode: 'idle',
      native: false,
      masks: [],
      selected: null,
      applying: false,
      sourceName: '',
      sourceSize: null,
      page: 'none',
      minimized: false,
    })
  }

  #lost(reason = WINDOW_LOST): void {
    this.hide(`${reason} Choose the window again and check your hidden areas.`)
    this.#reset()
    // Without a window there is only darkness left to record.
    if (this.#state.info) {
      this.#endedBy = reason
      void this.stopRecording()
    }
    void this.stopShare('sound')
  }

  /**
   * A stall changes neither the window nor the masks, so output may continue
   * by itself. Anything the user or the guard does meanwhile starts a new
   * epoch and wins. Repeated stalls wait for the user.
   */
  #stalled(): void {
    const now = performance.now()
    this.#stalls = this.#stalls.filter((at) => now - at < STALL_WINDOW_MS)
    this.#stalls.push(now)
    const recover =
      this.#state.mode === 'preview' &&
      this.#state.native &&
      this.#stalls.length <= MAX_STALLS
    this.hide(
      recover
        ? 'The computer paused for a moment. Resuming…'
        : 'Output keeps stalling. Close other apps, then review the window.',
    )
    if (recover) void this.#recover(this.#epoch)
  }

  async #recover(epoch: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, RECOVERY_DELAY_MS))
    if (epoch !== this.#epoch || this.#state.mode !== 'covered') return
    if (!(await this.#prepare())) return
    if (this.#active && !(await this.#arm())) return
    if (epoch !== this.#epoch) return
    this.#set({ notice: '', mode: 'preview' })
    this.#render()
  }

  #onCover(reason: CoverReason, session: number): void {
    // Window and timeout events may race the source ending and a new preview.
    const stale = session <= this.#retired
    switch (reason) {
      case 'window':
        if (!stale) this.#lost()
        break
      case 'timeout':
        if (!stale) this.#stalled()
        break
      case 'resized':
        if (this.#state.masks.length) this.hide(WINDOW_RESIZED)
        break
      case 'offline':
        this.#set({ online: false, shortcut: false })
        this.hide(
          'Native guard offline. Stop every output and restart VopiShield.',
        )
        break
      case 'shortcut':
      default:
        this.hide()
    }
  }

  async #load(
    sourceName: string,
    open: () => Promise<HTMLCanvasElement | null>,
    native = false,
  ): Promise<void> {
    if (this.#starting || isSourceLocked(this.#state)) return
    this.#reset()
    this.#set({ notice: '', saved: false, mode: 'loading' })
    const epoch = this.#epoch
    try {
      const source = await open()
      if (epoch !== this.#epoch) return
      if (!source?.width || !source.height) throw new Error('No frame')
      this.#source = source
      const { width, height } = source
      this.#set({ native, sourceSize: { width, height } })
      if (!(await this.#prepare())) return
      // Running outputs stay covered until the user approves the new window.
      this.#set({ sourceName, mode: this.#active ? 'review' : 'preview' })
      this.#render()
      this.#renderTimer = setInterval(() => this.#render(), FRAME_INTERVAL_MS)
    } catch {
      if (epoch !== this.#epoch) return
      this.#reset()
      this.notify(
        'Windows capture unavailable. Restore the window and select it again.',
      )
    }
  }

  /** Asks the guard for a new, unapproved session. */
  async #prepare(): Promise<boolean> {
    const epoch = this.#epoch
    const session = await this.#api.preview(!this.#state.native)
    if (this.#epoch !== epoch) return false
    if (!session) {
      this.#lost()
      return false
    }
    this.#session = session
    return true
  }

  /** Uses the current approval, or asks for one if nothing runs yet. */
  #join(): Promise<boolean> {
    return this.#armed ? Promise.resolve(true) : this.#arm()
  }

  async #arm(): Promise<boolean> {
    const epoch = this.#epoch
    if (this.#session === null && !(await this.#prepare())) return false
    const session = this.#session
    if (session === null) return false
    const ok = await this.#api.arm(session)
    if (epoch !== this.#epoch) return false
    if (!ok) {
      this.hide('Approval failed. Review the source again.')
      return false
    }
    this.#sequence = 0
    this.#armed = true
    if (this.#state.native) {
      clearInterval(this.#pulse)
      this.#pulse = setInterval(() => {
        this.#api.pulse(session).catch(() => this.hide())
      }, PULSE_INTERVAL_MS)
    }
    return true
  }

  /** Masks can change at any time, including while recording. */
  get #canEditMasks(): boolean {
    const { mode } = this.#state
    return !this.#edit && (mode === 'preview' || mode === 'review')
  }

  async #addMask(mask: Mask): Promise<void> {
    const count = this.#state.masks.length
    if (count >= MAX_MASKS) return
    await this.#applyMasks([...this.#state.masks, mask])
    if (this.#state.masks.length > count) this.selectMask(count)
  }

  #replaceMask(index: number, mask: Mask): Promise<void> {
    return this.#applyMasks(
      this.#state.masks.map((old, i) => (i === index ? mask : old)),
    )
  }

  async #applyMasks(masks: readonly Mask[]): Promise<void> {
    if (!this.#canEditMasks) return
    this.#drag = null
    if (this.#state.native) {
      const edit = {}
      this.#edit = edit
      this.#set({ applying: true })
      // Show the change at once. The GPU follows with the next frame.
      if (this.#preview)
        drawMasks(this.#previewContext(this.#preview), masks, this.#state.style)
      const ok = await this.#api.setMasks([...masks]).catch(() => false)
      if (this.#edit !== edit) return
      this.#edit = null
      this.#set({ applying: false })
      if (!ok) {
        this.#lost(MASK_FAILED)
        return
      }
    }
    this.#set({ masks })
    this.#render()
  }

  #startClock(): void {
    let recorded = 0
    let last = Date.now()
    this.#clock = setInterval(() => {
      const now = Date.now()
      if (!this.#state.paused) recorded += now - last
      last = now
      this.#set({ seconds: Math.floor(recorded / 1000) })
    }, CLOCK_INTERVAL_MS)
  }

  #startDemo(): void {
    this.#demo = new DemoRecorder(this.#output, {
      write: (data) => this.#api.write(data),
      onStarted: () => this.#set({ phase: 'recording' }),
      onFailure: () => void this.stopRecording(),
      onStopped: (ok) => void this.#finishDemo(ok),
    })
    // A canvas stream only emits changes, so keep repainting the cover.
    this.#coverTimer = setInterval(() => {
      if (this.#state.mode !== 'preview') drawCover(context2d(this.#output))
    }, FRAME_INTERVAL_MS)
  }

  async #finishDemo(ok: boolean): Promise<void> {
    this.#invalidate()
    clearInterval(this.#clock)
    clearInterval(this.#coverTimer)
    const closed = await this.#api.finish('file').catch(() => false)
    this.#demo = null
    this.#finished(ok && closed)
  }

  #render(): void {
    const { mode, native, masks, phase, sourceSize } = this.#state
    const source = this.#source
    if (this.#edit || !source || !this.#preview) return
    if (mode !== 'preview' && mode !== 'review') return
    if (
      native &&
      (source.width !== sourceSize?.width ||
        source.height !== sourceSize.height)
    ) {
      // Emptied by the preload script when the window is gone.
      if (!source.width || !source.height) return this.#lost()
      const { width, height } = source
      this.#set({ sourceSize: { width, height } })
    }
    try {
      const context = this.#previewContext(this.#preview)
      // The GPU has already covered a real window.
      paint(context, source, native ? [] : masks, this.#state.style)
      if (mode === 'preview' && phase !== 'idle' && this.#demo?.active)
        this.#publishDemo()
      const outline = this.#outline()
      if (outline) drawOutline(context, outline)
    } catch {
      this.#lost()
    }
  }

  /** The mask being drawn, dragged or selected. Only shown in the preview. */
  #outline(): Mask | null {
    if (this.#drag) {
      const { start, end, grip } = this.#drag
      return grip ? adjust(grip, start, end) : box(start, end)
    }
    const { selected, masks } = this.#state
    return selected !== null ? (masks[selected] ?? null) : null
  }

  /** The practice slide is the only source recorded from a canvas. */
  #publishDemo(): void {
    if (!this.#armed || this.#inflight || this.#session === null) return
    const epoch = this.#epoch
    const sequence = ++this.#sequence
    const start = performance.now()
    const ticket = {}
    this.#inflight = ticket
    context2d(this.#pending).drawImage(
      this.#preview!,
      0,
      0,
      CANVAS_WIDTH,
      CANVAS_HEIGHT,
    )
    const timeout = () =>
      this.hide('Guard response delayed. Review the window to resume.')
    this.#deadline = setTimeout(timeout, APPROVAL_TIMEOUT_MS)
    this.#api.frame(this.#session, sequence).then(
      (ok) => {
        if (this.#inflight !== ticket || epoch !== this.#epoch) return
        clearTimeout(this.#deadline)
        this.#inflight = null
        if (!ok || performance.now() - start >= APPROVAL_TIMEOUT_MS)
          return timeout()
        if (this.#state.mode === 'preview' && this.#armed && this.#demo?.active)
          context2d(this.#output).drawImage(this.#pending, 0, 0)
      },
      () => {
        if (epoch === this.#epoch) timeout()
      },
    )
  }
}
