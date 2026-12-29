import type { AssistantAction, AssistantState, ToolCall } from './assistant'
import type {
  CoverStyle,
  Hiding,
  Mask,
  OutputTarget,
  VideoSettings,
} from './schemas'
import type { VideoPlan } from './video-plan'

export interface GuardStatus {
  online: boolean
  shortcut: boolean
}

export interface RecordingInfo {
  encoder: string
  format: 'MP4' | 'WebM' | 'Shared'
  /** What is really recorded. It can be less than the settings ask for. */
  video: VideoPlan
}

/** An open window. The icon is a data URL. */
export interface WindowChoice {
  name: string
  icon: string | null
}

export type UpdateResult =
  | { status: 'current' | 'unavailable' | 'failed' }
  | { status: 'downloaded'; version: string }

/** Why the main process latched the cover. */
export type CoverReason =
  | 'shortcut'
  | 'timeout'
  | 'window'
  | 'offline'
  /** The window has another size, so areas drawn by hand may be wrong. */
  | 'resized'

/** Why the dashboard covers. Only for the log. */
export const COVER_CAUSES = ['button', 'problem', 'change'] as const
export type CoverCause = (typeof COVER_CAUSES)[number]

/**
 * Whether the selected window is a browser, and what is shown of it. Missing:
 * the page was not found, so everything is covered.
 */
export type PageState = 'none' | 'unprotected' | 'found' | 'missing'

/** Renderer to main. The single source of truth for channel names and types. */
export interface IpcRequests {
  windows: { args: []; result: WindowChoice[] }
  select: { args: [index: number, id: number]; result: boolean }
  disconnect: { args: []; result: void }
  masks: {
    args: [id: number, revision: number, masks: Mask[]]
    result: boolean
  }
  /** What to find and hide, now and for every window chosen later. */
  hiding: { args: [rules: Hiding]; result: void }
  /** How covers look, now and for every window chosen later. */
  style: { args: [style: CoverStyle]; result: void }
  status: { args: []; result: GuardStatus }
  /** Answers the ping event: the dashboard is not frozen. */
  alive: { args: []; result: void }
  cover: { args: [why: CoverCause]; result: void }
  /** Leaves a gap in the file. Shared outputs go on. */
  pause: { args: [on: boolean]; result: boolean }
  preview: { args: [demo: boolean]; result: number | null }
  arm: { args: [session: number]; result: boolean }
  pulse: { args: [session: number]; result: void }
  frame: { args: [session: number, sequence: number]; result: boolean }
  begin: {
    args: [
      native: boolean,
      settings: VideoSettings,
      target: OutputTarget,
      /** Index into the last speakers reply. Only for sound. */
      speaker: number | null,
    ]
    /** Null when the user cancels the save dialog or the camera setup. */
    result: RecordingInfo | null
  }
  write: { args: [data: ArrayBuffer]; result: void }
  finish: { args: [target: OutputTarget]; result: boolean }
  /** Playback devices other than the default one. */
  speakers: { args: []; result: string[] }
  /** Plays the last finished recording in the default player. */
  play: { args: []; result: boolean }
  /** Shows it in its folder. */
  reveal: { args: []; result: boolean }
  /** Saves the part between two times, in seconds, as a new file. */
  trim: { args: [from: number, to: number]; result: boolean }
  cancelTrim: { args: []; result: void }
  /** Moves it to the recycle bin. */
  discard: { args: []; result: boolean }
  update: { args: []; result: UpdateResult }
  assistant: { args: []; result: AssistantState }
  act: { args: [action: AssistantAction]; result: void }
  /** What a tool call of the assistant did, in words. */
  done: { args: [id: number, text: string]; result: void }
}
export type IpcChannel = keyof IpcRequests

/** Main to renderer. */
export interface IpcEvents {
  'capture-lost': [id: number]
  cover: [reason: CoverReason, session: number]
  /** Texts hidden right now. Null when Windows cannot read text. */
  hidden: [count: number | null]
  page: [state: PageState]
  /** A minimized window has no picture. The video is dark until it is back. */
  minimized: [on: boolean]
  /** How much of the trimmed file is done, from 0 to 1. */
  trimmed: [share: number]
  ping: []
  assistant: [state: AssistantState]
  /** The assistant wants to use a tool. Answered with done. */
  tool: [id: number, call: ToolCall]
  /** An output stopped by itself, or its window was closed. */
  ended: [target: OutputTarget]
}

/** API exposed to the dashboard as window.shield. */
export interface ShieldApi {
  windows(): Promise<WindowChoice[]>
  select(index: number): Promise<boolean>
  disconnect(): Promise<void>
  setMasks(masks: Mask[]): Promise<boolean>
  setHiding(rules: Hiding): Promise<void>
  setStyle(style: CoverStyle): Promise<void>
  status(): Promise<GuardStatus>
  cover(why: CoverCause): Promise<void>
  pause(on: boolean): Promise<boolean>
  preview(demo: boolean): Promise<number | null>
  arm(session: number): Promise<boolean>
  pulse(session: number): Promise<void>
  frame(session: number, sequence: number): Promise<boolean>
  begin(
    native: boolean,
    settings: VideoSettings,
    target: OutputTarget,
    speaker: number | null,
  ): Promise<RecordingInfo | null>
  write(data: ArrayBuffer): Promise<void>
  finish(target: OutputTarget): Promise<boolean>
  speakers(): Promise<string[]>
  play(): Promise<boolean>
  reveal(): Promise<boolean>
  trim(from: number, to: number): Promise<boolean>
  cancelTrim(): Promise<void>
  onTrimmed(listener: (share: number) => void): () => void
  discard(): Promise<boolean>
  update(): Promise<UpdateResult>
  assistant(): Promise<AssistantState>
  act(action: AssistantAction): Promise<void>
  done(id: number, text: string): Promise<void>
  onAssistant(listener: (state: AssistantState) => void): () => void
  onTool(listener: (id: number, call: ToolCall) => void): () => void
  onLoss(listener: () => void): () => void
  onEnded(listener: (target: OutputTarget) => void): () => void
  onHidden(listener: (count: number | null) => void): () => void
  onPage(listener: (state: PageState) => void): () => void
  onMinimized(listener: (on: boolean) => void): () => void
  onCover(listener: (reason: CoverReason, session: number) => void): () => void
}
