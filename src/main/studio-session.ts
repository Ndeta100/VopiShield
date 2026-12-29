import type { CoverReason, RecordingInfo } from '../shared/ipc'
import type { Mask, OutputTarget, VideoSettings } from '../shared/schemas'
import type { OutputSlot, WindowCapture } from './capture/window-capture'
import type { GuardClient } from './guard/guard-client'
import type { DemoFile } from './recording/demo-file'
import { ENCODER_NAMES, type Codec, type Sink } from './recording/encoding'
import type { NativeRecorder } from './recording/native-recorder'

/** Everything with a side effect, so the approval rules can be unit tested. */
export interface StudioDependencies {
  guard: Pick<GuardClient, 'request' | 'status'>
  startCapture(hwnd: number, id: number, onLoss: () => void): WindowCapture
  startRecorder(options: {
    destination: string | null
    codec: Sink
    settings: VideoSettings
    audioWindow?: number
    requestFrame(session: number, sequence: number): Promise<OutputSlot | null>
    onFault(reason: CoverReason, session: number): void
  }): NativeRecorder
  chooseDestination(native: boolean): Promise<string | null>
  selectEncoder(destination: string, settings: VideoSettings): Promise<Codec>
  openDemoFile(path: string): DemoFile
  notifyCover(reason: CoverReason, session: number): void
  notifyCaptureLost(id: number): void
}

/** An approval bound to one guard session and one source. */
interface Route {
  session: number
  /** Null for the synthetic demo slide. */
  source: WindowCapture | null
  armed: boolean
}

/**
 * Owns the source, the recording and the approval that connects them.
 *
 * Every await is followed by a check that the route is still the one the call
 * started with. Without it, a late reply could approve output that was covered
 * in the meantime. Keep that check when changing this file.
 */
export class StudioSession {
  readonly #deps: StudioDependencies
  #capture: WindowCapture | null = null
  #windowId: number | null = null
  #route: Route | null = null
  #recorder: NativeRecorder | null = null
  #demoFile: DemoFile | null = null
  #destination: string | null = null
  #lastFile: string | null = null

  constructor(deps: StudioDependencies) {
    this.#deps = deps
  }

  get recording(): boolean {
    return this.#recorder !== null || this.#demoFile !== null
  }

  /** Withdraws the current approval and covers the recording. */
  revoke(): void {
    this.#route = null
    this.#recorder?.cover()
    this.#capture?.revoke()
  }

  disconnect(): void {
    this.revoke()
    this.#capture?.stop()
    this.#capture = null
    this.#windowId = null
  }

  fault(reason: CoverReason, session: number): void {
    this.revoke()
    if (reason === 'offline') this.disconnect()
    this.#deps.notifyCover(reason, session)
  }

  select(hwnd: number, id: number): boolean {
    if (this.recording || !this.#deps.guard.status.online) return false
    this.disconnect()
    this.#windowId = hwnd
    this.#capture = this.#deps.startCapture(hwnd, id, () => {
      this.disconnect()
      void this.#deps.guard.request('C')
      this.#deps.notifyCaptureLost(id)
    })
    return true
  }

  updateMasks(id: number, revision: number, masks: Mask[]): boolean {
    if (this.recording || !this.#capture || !this.#deps.guard.status.online)
      return false
    return this.#capture.update(id, revision, masks)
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
    if (route.source && !this.#recorder?.arm(session)) return false
    route.armed = true
    return true
  }

  pulse(session: number): void {
    if (this.#route?.armed && this.#route.session === session)
      this.#recorder?.pulse(session)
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
  ): Promise<RecordingInfo | null> {
    const source = this.#capture
    if (this.recording || native !== (source !== null))
      throw new Error('Already recording')
    if (target === 'live') {
      if (!native) throw new Error('Live output needs a window')
      return this.#beginNative(null, 'live', settings)
    }
    const destination = await this.#deps.chooseDestination(native)
    if (!destination) return null
    const codec = native
      ? await this.#deps.selectEncoder(destination, settings)
      : null
    if (this.recording || source !== this.#capture)
      throw new Error('Source changed')

    if (codec) return this.#beginNative(destination, codec, settings)
    if (!/\.webm$/i.test(destination)) throw new Error('Choose a WebM file')
    this.#demoFile = this.#deps.openDemoFile(destination)
    this.#destination = destination
    return { encoder: 'Chromium · VP8', format: 'WebM' }
  }

  write(data: ArrayBuffer): void {
    if (!this.#demoFile) throw new Error('Not recording')
    this.#demoFile.write(data)
  }

  /** Resolves to true only when the file was finalized cleanly. */
  async finish(): Promise<boolean> {
    this.revoke()
    if (this.#recorder) {
      const recorder = this.#recorder
      const ok = await recorder.stop()
      if (this.#recorder === recorder) this.#recorder = null
      this.#rememberFile()
      return ok
    }
    this.#closeDemoFile()
    this.#rememberFile()
    return true
  }

  /** The last finished file. The dashboard can act on it but never name it. */
  get lastFile(): string | null {
    return this.recording ? null : this.#lastFile
  }

  forgetLastFile(): void {
    this.#lastFile = null
  }

  /** Test hook: see WindowCapture.pausePreview. */
  pausePreview(paused: boolean): void {
    this.#capture?.pausePreview(paused)
  }

  async #beginNative(
    destination: string | null,
    codec: Sink,
    settings: VideoSettings,
  ): Promise<RecordingInfo> {
    const recorder = this.#deps.startRecorder({
      destination,
      codec,
      settings,
      ...(settings.audio && codec !== 'live' && this.#windowId !== null
        ? { audioWindow: this.#windowId }
        : {}),
      requestFrame: (session, sequence) =>
        this.#requestSlot(session, sequence, settings.height),
      onFault: (reason, session) => this.fault(reason, session),
    })
    this.#recorder = recorder
    if (!(await recorder.ready) || this.#recorder !== recorder) {
      if (this.#recorder === recorder) this.#recorder = null
      await recorder.stop()
      throw new Error('Native recorder unavailable')
    }
    this.#destination = destination
    if (codec === 'live')
      return { encoder: 'Protected GPU output', format: 'Live window' }
    return {
      encoder: ENCODER_NAMES[codec],
      format: codec === 'vp8' ? 'WebM' : 'MP4',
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

  async #requestSlot(
    session: number,
    sequence: number,
    height: number,
  ): Promise<OutputSlot | null> {
    const route = await this.#approve(session, sequence)
    if (!route?.source) return null
    const slot = await route.source.output(session, sequence, height)
    if (!slot) return null
    if (this.#route !== route || !this.#deps.guard.status.online) {
      slot.release()
      return null
    }
    return slot
  }

  #rememberFile(): void {
    if (this.#destination) this.#lastFile = this.#destination
    this.#destination = null
  }

  #closeDemoFile(): void {
    const file = this.#demoFile
    this.#demoFile = null
    file?.close()
  }
}
