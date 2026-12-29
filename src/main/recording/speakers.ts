import { execFile } from 'node:child_process'

export interface Speaker {
  id: string
  name: string
}

/** Parses the "id<tab>name" lines of VopiRecorder --speakers. */
export function parseSpeakers(output: string): Speaker[] {
  return output.split(/\r?\n/).flatMap((line) => {
    const tab = line.indexOf('\t')
    return tab > 0
      ? [{ id: line.slice(0, tab), name: line.slice(tab + 1) }]
      : []
  })
}

/** Lists playback devices. The dashboard only ever sees names and indexes. */
export class SpeakerList {
  readonly #recorder: string
  #speakers: Speaker[] = []

  constructor(recorder: string) {
    this.#recorder = recorder
  }

  async list(): Promise<string[]> {
    const output = await new Promise<string>((resolve, reject) => {
      execFile(
        this.#recorder,
        ['--speakers'],
        { encoding: 'utf8', timeout: 5000, windowsHide: true },
        (error, stdout) =>
          error ? reject(new Error(error.message)) : resolve(stdout),
      )
    })
    this.#speakers = parseSpeakers(output)
    return this.#speakers.map(({ name }) => name)
  }

  id(index: number | null): string | null {
    return index === null ? null : (this.#speakers[index]?.id ?? null)
  }
}
