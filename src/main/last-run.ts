import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

/**
 * Remembers on disk that the app is running and what it records. A crash of
 * the whole app cannot show anything by itself, so the next start tells.
 */
export class LastRun {
  readonly #file: string
  /** Set when the last run did not end properly. */
  readonly crashed: boolean
  /** What it was recording then. The recorder finishes its file by itself. */
  readonly recording: string | null

  constructor(file: string) {
    this.#file = file
    this.crashed = existsSync(file)
    const recording = this.crashed ? this.#read() : ''
    this.recording = recording && existsSync(recording) ? recording : null
    this.recordingTo(null)
  }

  #read(): string {
    try {
      return readFileSync(this.#file, 'utf8')
    } catch {
      return ''
    }
  }

  recordingTo(destination: string | null): void {
    try {
      writeFileSync(this.#file, destination ?? '')
    } catch {
      // Only the message after a crash would be missing.
    }
  }

  end(): void {
    rmSync(this.#file, { force: true })
  }
}
