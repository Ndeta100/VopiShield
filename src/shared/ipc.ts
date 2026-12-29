import type { Mask, VideoSettings } from './schemas'

export interface GuardStatus {
  online: boolean
  shortcut: boolean
}

export interface RecordingInfo {
  encoder: string
  format: 'MP4' | 'WebM'
}

/** Why the main process latched the cover. */
export type CoverReason =
  'shortcut' | 'timeout' | 'window' | 'offline' | 'recorder'

/** Renderer to main. The single source of truth for channel names and types. */
export interface IpcRequests {
  windows: { args: []; result: string[] }
  select: { args: [index: number, id: number]; result: boolean }
  disconnect: { args: []; result: void }
  masks: {
    args: [id: number, revision: number, masks: Mask[]]
    result: boolean
  }
  status: { args: []; result: GuardStatus }
  cover: { args: []; result: void }
  preview: { args: [demo: boolean]; result: number | null }
  arm: { args: [session: number]; result: boolean }
  pulse: { args: [session: number]; result: void }
  frame: { args: [session: number, sequence: number]; result: boolean }
  begin: {
    args: [native: boolean, settings: VideoSettings]
    /** Null when the user cancels the save dialog. */
    result: RecordingInfo | null
  }
  write: { args: [data: ArrayBuffer]; result: void }
  finish: { args: []; result: boolean }
}
export type IpcChannel = keyof IpcRequests

/** Main to renderer. */
export interface IpcEvents {
  'capture-lost': [id: number]
  cover: [reason: CoverReason, session: number]
}

/** API exposed to the dashboard as window.shield. */
export interface ShieldApi {
  windows(): Promise<string[]>
  select(index: number): Promise<boolean>
  disconnect(): Promise<void>
  setMasks(masks: Mask[]): Promise<boolean>
  status(): Promise<GuardStatus>
  cover(): Promise<void>
  preview(demo: boolean): Promise<number | null>
  arm(session: number): Promise<boolean>
  pulse(session: number): Promise<void>
  frame(session: number, sequence: number): Promise<boolean>
  begin(native: boolean, settings: VideoSettings): Promise<RecordingInfo | null>
  write(data: ArrayBuffer): Promise<void>
  finish(): Promise<boolean>
  onLoss(listener: () => void): () => void
  onCover(listener: (reason: CoverReason, session: number) => void): () => void
}
