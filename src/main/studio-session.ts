import type { CoverReason, RecordingInfo } from '../shared/ipc'
import {
  DEFAULT_COVER_STYLE,
  DEFAULT_HIDING,
  outputSchema,
  type CoverStyle,
  type Hiding,
  type Mask,
  type OutputTarget,
  type VideoSettings,
} from '../shared/schemas'
import { planVideo, type Size, type VideoPlan } from '../shared/video-plan'
import type { OutputSlot, WindowCapture } from './capture/window-capture'
import type { GuardClient } from './guard/guard-client'
import type { DemoFile } from './recording/demo-file'
import { FrameBroker } from './recording/frame-broker'
import {
  ENCODER_NAMES,
  planFor,
  type Codec,
  type Sink,
} from './recording/encoding'
import type { NativeRecorder } from './recording/native-recorder'

/** Everything with a side effect, so the approval rules can be unit tested. */
export interface StudioDependencies {
  guard: Pick<GuardClient, 'request' | 'status'>
  startCapture(
    hwnd: number,
    id: number,
    hiding: Hiding,
    style: CoverStyle,
    onLoss: () => void,
    onResized: () => void,
  ): WindowCapture
  startRecorder(options: {
    destination: string | null
    codec: Sink
    video: VideoPlan
    audioWindow?: number
    speaker?: string
    requestFrame(session: number, sequence: number): Promise<OutputSlot | null>
    onFault(reason: CoverReason, session: number): void
    onEnded(): void
  }): NativeRecorder
  /** False when the user declines to install the camera component. */
  prepareCamera(): Promise<boolean>
  /** The recording is complete on disk. */
  onFileFinished?: () => void
  chooseDestination(native: boolean): Promise<string | null>
  selectEncoder(
    destination: string,
    planOf: (codec: Codec) => VideoPlan,
  ): Promise<Codec>
  openDemoFile(path: string): DemoFile
  notifyCover(reason: CoverReason, session: number): void
  notifyEnded(target: OutputTarget): void
  notifyCaptureLost(id: number): void
}

/** The practice slide is drawn on a canvas of a fixed size. */
const DEMO_VIDEO: VideoPlan = { width: 1280, height: 720, fps: 30, mbps: 4 }

function sizeOf(source: WindowCapture | null): Size {
  if (!source?.size) throw new Error('No frame yet')
  return source.size
}

/** An approval bound to one guard session and one source. */
interface Route {
  session: number
  /** Null for the synthetic demo slide. */
  source: WindowCapture | null
  armed: boolean
}

/**
 * Owns the source, the outputs and the approval that connects them. Outputs
 * run in separate processes, so one can fail or stop without the others, but
 * a cover always reaches all of them.
 *
 * Every await is followed by a check that the route is still the one the call
 * started with. Without it, a late reply could approve output that was covered
 * in the meantime. Keep that check when changing this file.
 */
export class StudioSession {
  readonly #deps: StudioDependencies
  #capture: WindowCapture | null = null
  #windowId: number | null = null
  /** Whether the user drew areas on the current window. */
  #masked = false
  /** Everything is hidden until the dashboard says otherwise. */
  #hiding = DEFAULT_HIDING
  #style = DEFAULT_COVER_STYLE
  #route: Route | null = null
  readonly #recorders = new Map<OutputTarget, NativeRecorder>()
  readonly #broker = new FrameBroker((session, size) =>
    this.#render(session, size),
  )
  #sequence = 0
  #demoFile: DemoFile | null = null
  #destination: string | null = null
  #lastFile: string | null = null

  constructor(deps: StudioDependencies) {
    this.#deps = deps
  }

  get recording(): boolean {
    return this.#recorders.size > 0 || this.#demoFile !== null
  }

  /** Withdraws the current approval and covers every output. */
  revoke(): void {
    this.#route = null
    for (const recorder of this.#recorders.values()) recorder.cover()
    this.#capture?.revoke()
  }

  disconnect(): void {
    this.revoke()
    this.#capture?.stop()
    this.#capture = null
    this.#windowId = null
    this.#masked = false
  }

  fault(reason: CoverReason, session: number): void {
    this.revoke()
    if (reason === 'offline') this.disconnect()
    this.#deps.notifyCover(reason, session)
  }

  select(hwnd: number, id: number): boolean {
    // The live window and camera stay covered until the new source is approved.
    // Files and sound belong to one window.
    if (
      this.#demoFile ||
      this.#recorders.has('file') ||
      this.#recorders.has('sound') ||
      !this.#deps.guard.status.online
    )
      return false
    this.disconnect()
    this.#windowId = hwnd
    this.#capture = this.#deps.startCapture(
      hwnd,
      id,
      this.#hiding,
      this.#style,
      () => {
        this.disconnect()
        void this.#deps.guard.request('C')
        this.#deps.notifyCaptureLost(id)
      },
      () => this.#resized(),
    )
    return true
  }

  updateMasks(id: number, revision: number, masks: Mask[]): boolean {
    if (!this.#capture || !this.#deps.guard.status.online) return false
    const ok = this.#capture.update(id, revision, masks)
    if (ok) this.#masked = masks.length > 0
    return ok
  }

  /**
   * Text and browser tabs are found again at the new size. Areas drawn by hand
   * may cover the wrong place, so the user has to look at them first.
   */
  #resized(): void {
    if (!this.#masked) return
    const session = this.#route?.session ?? 0
    this.revoke()
    void this.#deps.guard.request('C')
    this.#deps.notifyCover('resized', session)
  }

  setHiding(rules: Hiding): void {
    this.#hiding = rules
    this.#capture?.hide(rules)
  }

  setStyle(style: CoverStyle): void {
    this.#style = style
    this.#capture?.paint(style)
  }

  async cover(): Promise<void> {
    this.revoke()
    await this.#deps.guard.request('C')
  }

  /** Binds a new, unapproved session to the current source. */
  async preview(demo: boolean): Promise<number | null> {
    this.revoke()
    const source = this.#capture
    if (demo === (source !== null)) return null
    const id = demo ? 0 : this.#windowId
    if (id === null) return null
    const reply = await this.#deps.guard.request(`P ${id}`)
    if (reply?.type !== 'PREVIEW' || source !== this.#capture) return null
    this.#route = { session: reply.value, source, armed: false }
    return reply.value
  }

  /** Turns a reviewed preview into an approval. */
  async arm(session: number): Promise<boolean> {
    const route = this.#route
    if (
      !this.recording ||
      route?.session !== session ||
      route.source !== this.#capture
    )
      return false
    const reply = await this.#deps.guard.request('A ' + session)
    if (
      this.#route !== route ||
      reply?.type !== 'ARMED' ||
      reply.value !== session
    )
      return false
    if (route.source) {
      // One that is still starting is armed by #beginNative instead.
      const armed = [...this.#recorders.values()].filter((recorder) =>
        recorder.arm(session),
      )
      if (!armed.length) return false
    }
    route.armed = true
    return true
  }

  pulse(session: number): void {
    if (!this.#route?.armed || this.#route.session !== session) return
    for (const recorder of this.#recorders.values()) recorder.pulse(session)
  }

  /** Approves one demo snapshot. Windows never take this path. */
  async approveDemoFrame(session: number, sequence: number): Promise<boolean> {
    if (!this.#demoFile || this.#capture) return false
    return (await this.#approve(session, sequence)) !== null
  }

  async begin(
    native: boolean,
    settings: VideoSettings,
    target: OutputTarget = 'file',
    speaker: string | null = null,
  ): Promise<RecordingInfo | null> {
    const source = this.#capture
    this.#assertCanBegin(target, native, source)
    if (target !== 'file') {
      if (!native) throw new Error('Sharing needs a window')
      if ((target === 'sound') !== (speaker !== null))
        throw new Error('Choose a playback device for sound')
      if (target === 'camera' && !(await this.#deps.prepareCamera()))
        return null
      this.#assertCanBegin(target, native, source)
      return this.#beginNative(
        target,
        null,
        target,
        planVideo(sizeOf(source), settings, target),
        speaker,
      )
    }
    const destination = await this.#deps.chooseDestination(native)
    if (!destination) return null
    if (native) {
      const plan = planVideo(sizeOf(source), settings)
      const planOf = (codec: Codec) => planFor(codec, plan, settings.quality)
      const codec = await this.#deps.selectEncoder(destination, planOf)
      this.#assertCanBegin(target, native, source)
      return this.#beginNative(
        target,
        destination,
        codec,
        planOf(codec),
        null,
        settings.audio,
      )
    }
    this.#assertCanBegin(target, native, source)
    if (!/\.webm$/i.test(destination)) throw new Error('Choose a WebM file')
    this.#demoFile = this.#deps.openDemoFile(destination)
    this.#destination = destination
    return { encoder: 'Chromium · VP8', format: 'WebM', video: DEMO_VIDEO }
  }

  /** Pauses the file only. The practice slide is paused by the dashboard. */
  pause(on: boolean): boolean {
    const recorder = this.#recorders.get('file')
    recorder?.pause(on)
    return recorder !== undefined
  }

  write(data: ArrayBuffer): void {
    if (!this.#demoFile) throw new Error('Not recording')
    this.#demoFile.write(data)
  }

  /**
   * Stops one output. The others keep their approval. Resolves to true only
   * when the output ended cleanly.
   */
  async finish(target: OutputTarget): Promise<boolean> {
    const recorder = this.#recorders.get(target)
    if (!recorder) {
      if (target !== 'file' || !this.#demoFile) return false
      this.revoke()
      this.#closeDemoFile()
      this.#rememberFile()
      return true
    }
    if (this.#recorders.size === 1) this.revoke()
    else recorder.cover()
    const ok = await recorder.stop()
    if (this.#recorders.get(target) === recorder) this.#recorders.delete(target)
    // Two outputs can stop at once. Nothing may stay approved after the last.
    if (!this.recording) this.revoke()
    if (target === 'file') this.#rememberFile()
    return ok
  }

  async finishAll(): Promise<void> {
    this.revoke()
    await Promise.all(outputSchema.options.map((target) => this.finish(target)))
  }

  /** The last finished file. The dashboard can act on it but never name it. */
  get lastFile(): string | null {
    return this.#destination === null ? this.#lastFile : null
  }

  forgetLastFile(): void {
    this.#lastFile = null
  }

  /** A trimmed copy takes the place of the recording. */
  replaceLastFile(file: string): void {
    this.#lastFile = file
  }

  /** Test hook: see WindowCapture.pausePreview. */
  pausePreview(paused: boolean): void {
    this.#capture?.pausePreview(paused)
  }

  /** Checked again after every await, because each one can take minutes. */
  #assertCanBegin(
    target: OutputTarget,
    native: boolean,
    source: WindowCapture | null,
  ): void {
    if (this.#recorders.has(target) || this.#demoFile)
      throw new Error('Already running')
    if (native !== (source !== null) || source !== this.#capture)
      throw new Error('Source changed')
  }

  async #beginNative(
    target: OutputTarget,
    destination: string | null,
    codec: Sink,
    video: VideoPlan,
    speaker: string | null = null,
    audio = speaker !== null,
  ): Promise<RecordingInfo> {
    const recorder = this.#deps.startRecorder({
      destination,
      codec,
      video,
      ...(audio && this.#windowId !== null
        ? { audioWindow: this.#windowId }
        : {}),
      ...(speaker !== null ? { speaker } : {}),
      requestFrame: (session) => this.#broker.request(session, video),
      onFault: (reason, session) => {
        // A late timeout must not cover the session that replaced it.
        if (this.#route?.session === session) this.fault(reason, session)
      },
      onEnded: () => this.#deps.notifyEnded(target),
    })
    this.#recorders.set(target, recorder)
    if (!(await recorder.ready) || this.#recorders.get(target) !== recorder) {
      if (this.#recorders.get(target) === recorder)
        this.#recorders.delete(target)
      await recorder.stop()
      throw new Error('Native output unavailable')
    }
    if (target === 'file') this.#destination = destination
    // Joins outputs that are already approved. Otherwise it stays covered.
    if (this.#route?.armed && this.#route.source)
      recorder.arm(this.#route.session)
    if (target !== 'file')
      return { encoder: 'Protected GPU output', format: 'Shared', video }
    return {
      encoder: ENCODER_NAMES[codec as Codec],
      format: codec === 'vp8' ? 'WebM' : 'MP4',
      video,
    }
  }

  /** Returns the route only if the guard approved this exact frame. */
  async #approve(session: number, sequence: number): Promise<Route | null> {
    const route = this.#route
    if (
      !this.recording ||
      !route?.armed ||
      route.session !== session ||
      route.source !== this.#capture
    )
      return null
    const reply = await this.#deps.guard.request(`F ${session} ${sequence}`)
    if (
      this.#route !== route ||
      reply?.type !== 'FRAME' ||
      reply.value !== sequence
    )
      return null
    return route
  }

  async #render(session: number, size: Size): Promise<OutputSlot | null> {
    // The guard only accepts rising numbers, whichever output is asking.
    const sequence = ++this.#sequence
    const route = await this.#approve(session, sequence)
    if (!route?.source) return null
    const slot = await route.source.output(session, sequence, size)
    if (!slot) return null
    if (this.#route !== route || !this.#deps.guard.status.online) {
      slot.release()
      return null
    }
    return slot
  }

  #rememberFile(): void {
    if (this.#destination) this.#deps.onFileFinished?.()
    if (this.#destination) this.#lastFile = this.#destination
    this.#destination = null
  }

  #closeDemoFile(): void {
    const file = this.#demoFile
    this.#demoFile = null
    file?.close()
  }
}
