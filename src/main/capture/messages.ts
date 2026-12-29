import type { PageState } from '../../shared/ipc'
import type { Size } from '../../shared/video-plan'

export interface Ticket {
  session: number
  sequence: number
}

export interface CaptureWorkerData {
  hwnd: number
  addon: string
  /** See encodeHiding. */
  hiding: Uint8Array
  /** See encodeStyle. */
  style: number
}

export type ToWorker =
  | { type: 'stop' }
  /** The preview texture reached the renderer: poll for the next one. */
  | { type: 'sent' }
  | { type: 'pause-preview'; paused: boolean }
  | { type: 'output'; ticket: Ticket; size: Size; revision: number }
  | { type: 'masks'; data: Uint8Array }
  | { type: 'hiding'; data: Uint8Array }
  | { type: 'style'; value: number }
  | { type: 'release'; slot: number }

interface Texture extends Size {
  slot: number
  revision: number
}

export type FromWorker =
  /** The driver answered a poll but the window has not changed. */
  | { type: 'healthy' }
  /** Null when Windows cannot read text on this computer. */
  | { type: 'hidden'; count: number | null }
  | { type: 'page'; state: PageState }
  /** Always sent before the first picture of the new size. */
  | { type: 'resized' }
  | { type: 'minimized'; on: boolean }
  | { type: 'denied'; ticket: Ticket; revision: number }
  | ({ type: 'preview'; handle: Uint8Array } & Texture)
  | ({ type: 'output'; ticket: Ticket; name: string } & Texture)
