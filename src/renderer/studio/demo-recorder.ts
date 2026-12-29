/** A WebM file smaller than this holds a header but no video. */
const MIN_BYTES = 100
const FIRST_DATA_TIMEOUT_MS = 10_000
const CHUNK_INTERVAL_MS = 500

export interface DemoRecorderEvents {
  write(data: ArrayBuffer): Promise<void>
  /** The first video data reached the disk. */
  onStarted(): void
  /** Encoding or writing failed. The owner should call stop(). */
  onFailure(): void
  /** All pending data is flushed. False means the file may be incomplete. */
  onStopped(ok: boolean): void
}

/** Records the synthetic demo canvas. Windows use the native recorder. */
export class DemoRecorder {
  readonly #media: MediaRecorder
  readonly #stream: MediaStream
  readonly #events: DemoRecorderEvents
  readonly #watchdog: ReturnType<typeof setTimeout>
  #queue = Promise.resolve()
  #failed = false
  #bytes = 0

  constructor(canvas: HTMLCanvasElement, events: DemoRecorderEvents) {
    this.#events = events
    this.#stream = canvas.captureStream(30)
    this.#media = new MediaRecorder(this.#stream, {
      mimeType: 'video/webm;codecs=vp8',
      videoBitsPerSecond: 4_000_000,
    })
    this.#watchdog = setTimeout(() => {
      if (this.#bytes < MIN_BYTES) this.#fail()
    }, FIRST_DATA_TIMEOUT_MS)
    this.#media.ondataavailable = ({ data }) => this.#enqueue(data)
    this.#media.onerror = () => this.#fail()
    this.#media.onstop = () => void this.#finish()
    this.#media.start(CHUNK_INTERVAL_MS)
  }

  /** Also while paused: frames must go on, or the guard covers the output. */
  get active(): boolean {
    return this.#media.state !== 'inactive'
  }

  pause(on: boolean): void {
    if (on) this.#media.pause()
    else this.#media.resume()
  }

  stop(): void {
    if (this.active) this.#media.stop()
  }

  #fail() {
    this.#failed = true
    this.#events.onFailure()
  }

  #enqueue(data: Blob) {
    if (!data.size) return
    this.#queue = this.#queue
      .then(async () => {
        if (this.#failed) return
        await this.#events.write(await data.arrayBuffer())
        const started = this.#bytes >= MIN_BYTES
        this.#bytes += data.size
        if (!started && this.#bytes >= MIN_BYTES && this.active) {
          clearTimeout(this.#watchdog)
          this.#events.onStarted()
        }
      })
      .catch(() => this.#fail())
  }

  async #finish() {
    clearTimeout(this.#watchdog)
    for (const track of this.#stream.getTracks()) track.stop()
    await this.#queue
    this.#events.onStopped(!this.#failed && this.#bytes >= MIN_BYTES)
  }
}
