/** Counted instead of measured, so that a sleeping computer is not a hang. */
const INTERVAL_MS = 1000
const MAX_MISSED = 5

/**
 * Asks the dashboard for a sign of life. Windows reports a crash, but not a
 * dashboard that is frozen or whose end was never reported. `onHang` runs once
 * for every row of missed answers.
 */
export class Heartbeat {
  #missed = 0
  readonly #timer: NodeJS.Timeout

  constructor(ping: () => void, onHang: () => void) {
    this.#timer = setInterval(() => {
      if (++this.#missed > MAX_MISSED) {
        this.#missed = 0
        onHang()
      }
      ping()
    }, INTERVAL_MS)
  }

  /** The dashboard answered, or is about to load again. */
  alive(): void {
    this.#missed = 0
  }

  stop(): void {
    clearInterval(this.#timer)
  }
}
