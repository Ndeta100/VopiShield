import type { ToolCall } from '../../shared/assistant'

const NOT_READY = 'Not done: VopiShield is not ready. Try again.'
/** The user may be choosing a file name. */
const TIMEOUT_MS = 5 * 60_000

/** Sends tool calls to the dashboard, which owns every setting. */
export class ToolRunner {
  #serial = 0
  readonly #waiting = new Map<number, (text: string) => void>()

  constructor(private readonly send: (id: number, call: ToolCall) => void) {}

  run(call: ToolCall): Promise<string> {
    const id = ++this.#serial
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.finish(id, NOT_READY), TIMEOUT_MS)
      this.#waiting.set(id, (text) => {
        clearTimeout(timer)
        resolve(text)
      })
      this.send(id, call)
    })
  }

  finish(id: number, text: string): void {
    const resolve = this.#waiting.get(id)
    this.#waiting.delete(id)
    resolve?.(text)
  }

  /** The dashboard is gone and answers nothing it was asked before. */
  reset(): void {
    for (const id of [...this.#waiting.keys()]) this.finish(id, NOT_READY)
  }
}
