import type { OutputSlot } from '../capture/window-capture'

type Produce = (session: number) => Promise<OutputSlot | null>

/**
 * Lets several outputs share one capture worker, which renders one frame at a
 * time. Requests that arrive during a render share the next frame, so more
 * outputs do not mean more GPU work.
 */
export class FrameBroker {
  readonly #produce: Produce
  #waiting: {
    session: number
    resolve: (slot: OutputSlot | null) => void
  }[] = []
  #serving = false

  constructor(produce: Produce) {
    this.#produce = produce
  }

  request(session: number): Promise<OutputSlot | null> {
    return new Promise((resolve) => {
      this.#waiting.push({ session, resolve })
      if (!this.#serving) void this.#serve()
    })
  }

  async #serve(): Promise<void> {
    this.#serving = true
    for (let first; (first = this.#waiting[0]);) {
      const { session } = first
      // A frame approved for one session must never reach another.
      const batch = this.#waiting.filter((one) => one.session === session)
      this.#waiting = this.#waiting.filter((one) => one.session !== session)
      const slot = await this.#produce(session).catch(() => null)
      const leases = slot && share(slot, batch.length)
      batch.forEach(({ resolve }, index) => resolve(leases?.[index] ?? null))
    }
    this.#serving = false
  }
}

/** Returns the texture to the pool once every holder has released it. */
function share(slot: OutputSlot, count: number): OutputSlot[] {
  let held = count
  return Array.from({ length: count }, () => {
    let released = false
    return {
      name: slot.name,
      release() {
        if (released) return
        released = true
        if (--held === 0) slot.release()
      },
    }
  })
}
