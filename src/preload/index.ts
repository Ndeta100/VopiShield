import {
  contextBridge,
  ipcRenderer,
  sharedTexture,
  type IpcRendererEvent,
} from 'electron'
import type {
  IpcChannel,
  IpcEvents,
  IpcRequests,
  ShieldApi,
} from '../shared/ipc'

const MASK_TIMEOUT_MS = 2500

function invoke<C extends IpcChannel>(
  channel: C,
  ...args: IpcRequests[C]['args']
): Promise<IpcRequests[C]['result']> {
  return ipcRenderer.invoke(channel, ...args) as Promise<
    IpcRequests[C]['result']
  >
}

function on<E extends keyof IpcEvents>(
  event: E,
  listener: (...args: IpcEvents[E]) => void,
): () => void {
  const handler = (_event: IpcRendererEvent, ...args: unknown[]) =>
    listener(...(args as IpcEvents[E]))
  ipcRenderer.on(event, handler)
  return () => ipcRenderer.removeListener(event, handler)
}

let serial = 0
let activeId = 0
let revision = 0
/** Settles once a frame with the current source and masks has been drawn. */
let settleFirst: ((ok: boolean) => void) | null = null
let notifyLoss: (() => void) | null = null

/** The canvas lives in an inert template, so raw frames are never displayed. */
function surface(): HTMLCanvasElement | null {
  const template = document.getElementById('wgc') as HTMLTemplateElement | null
  return (template?.content.firstElementChild ??
    null) as HTMLCanvasElement | null
}

function settle(ok: boolean) {
  const finish = settleFirst
  settleFirst = null
  finish?.(ok)
}

function cancel() {
  activeId = 0
  revision = 0
  settle(false)
  const canvas = surface()
  if (canvas) canvas.width = 0
}

function loss(id: number) {
  if (id !== activeId) return
  cancel()
  void invoke('disconnect')
  notifyLoss?.()
}

sharedTexture.setSharedTextureReceiver(
  // eslint-disable-next-line @typescript-eslint/require-await -- Electron expects a promise.
  async ({ importedSharedTexture: texture }, ...args: unknown[]) => {
    const [id, frameRevision] = args as [number, number]
    let frame: VideoFrame | undefined
    try {
      if (id !== activeId || frameRevision !== revision) return
      frame = texture.getVideoFrame()
      const canvas = surface()!
      if (
        canvas.width !== frame.codedWidth ||
        canvas.height !== frame.codedHeight
      ) {
        canvas.width = frame.codedWidth
        canvas.height = frame.codedHeight
      }
      canvas.getContext('2d', { alpha: false })!.drawImage(frame, 0, 0)
      settle(true)
    } catch {
      loss(id)
    } finally {
      frame?.close()
      texture.release()
    }
  },
)
on('capture-lost', loss)
on('ping', () => void invoke('alive'))

/** Resolves on the next matching frame, or false when the source is lost. */
function awaitFrame(id: number, request: Promise<boolean>): Promise<boolean> {
  return new Promise((resolve) => {
    settleFirst = resolve
    request.then(
      (ok) => {
        if (!ok) loss(id)
      },
      () => loss(id),
    )
  })
}

const api: ShieldApi = {
  windows: () => invoke('windows'),
  disconnect() {
    cancel()
    return invoke('disconnect')
  },
  select(index) {
    cancel()
    const id = (activeId = ++serial)
    return awaitFrame(id, invoke('select', index, id))
  },
  async setMasks(masks) {
    const canvas = surface()
    if (!activeId || settleFirst || !canvas) return false
    const id = activeId
    // Blank the old frame first: it was drawn without the new masks.
    const context = canvas.getContext('2d')!
    context.fillStyle = '#000'
    context.fillRect(0, 0, canvas.width, canvas.height)
    const timer = setTimeout(() => loss(id), MASK_TIMEOUT_MS)
    try {
      return await awaitFrame(id, invoke('masks', id, ++revision, masks))
    } finally {
      clearTimeout(timer)
    }
  },
  setHiding: (rules) => invoke('hiding', rules),
  setStyle: (style) => invoke('style', style),
  status: () => invoke('status'),
  cover: (why) => invoke('cover', why),
  pause: (on) => invoke('pause', on),
  preview: (demo) => invoke('preview', demo),
  arm: (session) => invoke('arm', session),
  pulse: (session) => invoke('pulse', session),
  frame: (session, sequence) => invoke('frame', session, sequence),
  begin: (native, settings, target, speaker) =>
    invoke('begin', native, settings, target, speaker),
  write: (data) => invoke('write', data),
  finish: (target) => invoke('finish', target),
  speakers: () => invoke('speakers'),
  play: () => invoke('play'),
  reveal: () => invoke('reveal'),
  trim: (from, to) => invoke('trim', from, to),
  cancelTrim: () => invoke('cancelTrim'),
  onTrimmed: (listener) => on('trimmed', listener),
  discard: () => invoke('discard'),
  update: () => invoke('update'),
  assistant: () => invoke('assistant'),
  act: (action) => invoke('act', action),
  done: (id, text) => invoke('done', id, text),
  onAssistant: (listener) => on('assistant', listener),
  onTool: (listener) => on('tool', listener),
  onLoss(listener) {
    notifyLoss = listener
    return () => {
      if (notifyLoss === listener) notifyLoss = null
    }
  },
  onEnded: (listener) => on('ended', listener),
  onHidden: (listener) => on('hidden', listener),
  onPage: (listener) => on('page', listener),
  onMinimized: (listener) => on('minimized', listener),
  onCover: (listener) => on('cover', listener),
}
contextBridge.exposeInMainWorld('shield', api)
