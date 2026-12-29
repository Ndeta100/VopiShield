import { desktopCapturer } from 'electron'

/**
 * Lists capturable windows. The renderer only ever sees names and an index, so
 * it cannot ask for a window handle that was not offered to the user.
 */
export class WindowPicker {
  #choices: Electron.DesktopCapturerSource[] = []

  async list(ownSourceId: string): Promise<string[]> {
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: 0, height: 0 },
    })
    this.#choices = sources.filter(
      ({ id }) => id.startsWith('window:') && id !== ownSourceId,
    )
    return this.#choices.map(({ name }) => name)
  }

  /** Consumes the list: a stale index can never select another window. */
  take(index: number): number | null {
    const source = this.#choices[index]
    this.#choices = []
    const handle = Number(/^window:([1-9]\d*):/.exec(source?.id ?? '')?.[1])
    return Number.isSafeInteger(handle) && handle <= 0xffffffff ? handle : null
  }
}
