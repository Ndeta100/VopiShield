import { desktopCapturer } from 'electron'
import type { WindowChoice } from '../shared/ipc'

const ICON_SIZE = 32

/**
 * Lists capturable windows. The renderer only ever sees names and an index, so
 * it cannot ask for a window handle that was not offered to the user.
 */
export class WindowPicker {
  #choices: Electron.DesktopCapturerSource[] = []

  async list(ownSourceId: string): Promise<WindowChoice[]> {
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      // Thumbnails of every open window can block the app for seconds.
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: true,
    })
    this.#choices = sources.filter(
      ({ id }) => id.startsWith('window:') && id !== ownSourceId,
    )
    return this.#choices.map(({ name, appIcon }) => ({
      name,
      // Electron passes null for windows without an icon.
      icon:
        (appIcon as Electron.NativeImage | null)?.isEmpty() === false
          ? appIcon.resize({ height: ICON_SIZE }).toDataURL()
          : null,
    }))
  }

  /** Consumes the list: a stale index can never select another window. */
  take(index: number): number | null {
    const source = this.#choices[index]
    this.#choices = []
    const handle = Number(/^window:([1-9]\d*):/.exec(source?.id ?? '')?.[1])
    return Number.isSafeInteger(handle) && handle <= 0xffffffff ? handle : null
  }
}
