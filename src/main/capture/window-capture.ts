import { sharedTexture, type WebContents } from 'electron'
import type { Worker } from 'node:worker_threads'
import { APPROVAL_TIMEOUT_MS } from '../../shared/limits'
import type { PageState } from '../../shared/ipc'
import type { CoverStyle, Hiding, Mask } from '../../shared/schemas'
import type { Size } from '../../shared/video-plan'
import { logger } from '../logger'
import { encodeHiding, encodeStyle } from './hiding-packet'
import { encodeMasks } from './mask-packet'
import type { FromWorker, Ticket, ToWorker } from './messages'

/** A texture leased to the recorder. Release it exactly once. */
export interface OutputSlot {
  name: string
  release(): void
}
export interface WindowCapture {
  /** The window in real pixels. Null until the first frame arrives. */
  readonly size: Size | null
  stop(): void
  /** Drops an outstanding output request. */
  revoke(): void
  output(
    session: number,
    sequence: number,
    size: Size,
  ): Promise<OutputSlot | null>
  update(id: number, revision: number, masks: Mask[]): boolean
  /** Changes what is found and hidden by itself. */
  hide(rules: Hiding): void
  /** Changes how covers look. */
  paint(style: CoverStyle): void
  /** Test hook: proves that recording does not depend on the preview. */
  pausePreview(paused: boolean): void
}

export interface CaptureEvents {
  onLoss: () => void
  /** Null when Windows cannot read text on this computer. */
  onHidden: (count: number | null) => void
  onPage: (state: PageState) => void
  /** The window has another size. No picture of it was delivered yet. */
  onResized: () => void
  onMinimized: (on: boolean) => void
}

const FIRST_FRAME_TIMEOUT_MS = 6000
const HEARTBEAT_TIMEOUT_MS = 1250
/**
 * Slots 0-3 belong to the preview pool and 4-7 to the output pool: one for each
 * output. Keep in step with poolSize in native/capture/capture.hpp.
 */
const FIRST_OUTPUT_SLOT = 4

export function startWindowCapture(
  worker: Worker,
  contents: WebContents,
  id: number,
  { onLoss, onHidden, onPage, onResized, onMinimized }: CaptureEvents,
): WindowCapture {
  let stopped = false
  let expected = 0
  let source: Size | null = null
  let heartbeat: NodeJS.Timeout | undefined
  let pending: {
    ticket: Ticket
    size: Size
    resolve: (slot: OutputSlot | null) => void
    timer: NodeJS.Timeout
  } | null = null

  const post = (message: ToWorker) => worker.postMessage(message)
  const release = (slot: number) => {
    if (!stopped) post({ type: 'release', slot })
  }

  function settle(slot: OutputSlot | null) {
    if (!pending) return
    const { resolve, timer } = pending
    pending = null
    clearTimeout(timer)
    resolve(slot)
  }
  const revoke = () => settle(null)

  function stop() {
    if (stopped) return
    stopped = true
    revoke()
    clearTimeout(deadline)
    clearTimeout(heartbeat)
    post({ type: 'stop' })
  }
  function fail(error: Error) {
    if (stopped) return
    stop()
    logger.warn('Window capture stopped:', error.message)
    onLoss()
  }
  const deadline = setTimeout(
    () => fail(new Error('No first frame')),
    FIRST_FRAME_TIMEOUT_MS,
  )
  const matches = (ticket: Ticket) =>
    pending?.ticket.session === ticket.session &&
    pending.ticket.sequence === ticket.sequence

  function receiveOutput(message: Extract<FromWorker, { type: 'output' }>) {
    const { ticket, width, height, slot, revision, name } = message
    // Frames with older masks are dropped: update() already asked again.
    if (!pending || !matches(ticket) || revision < expected)
      return release(slot)
    if (
      revision !== expected ||
      width !== pending.size.width ||
      height !== pending.size.height ||
      slot < FIRST_OUTPUT_SLOT
    ) {
      revoke()
      return release(slot)
    }
    settle({ name, release: () => release(slot) })
  }

  async function receivePreview(
    message: Extract<FromWorker, { type: 'preview' }>,
  ) {
    const { width, height, slot, revision, handle } = message
    if (revision !== expected || slot >= FIRST_OUTPUT_SLOT) {
      release(slot)
      return post({ type: 'sent' })
    }
    source = { width, height }
    let texture: Electron.SharedTextureImported | undefined
    try {
      texture = sharedTexture.importSharedTexture({
        textureInfo: {
          pixelFormat: 'bgra',
          codedSize: { width, height },
          handle: { ntHandle: Buffer.from(handle) },
        },
        allReferencesReleased: () => release(slot),
      })
      await sharedTexture.sendSharedTexture(
        { frame: contents.mainFrame, importedSharedTexture: texture },
        id,
        revision,
      )
      clearTimeout(deadline)
      if (!stopped) post({ type: 'sent' })
    } catch (error) {
      fail(error instanceof Error ? error : new Error('Texture transfer'))
    } finally {
      texture?.release()
    }
  }

  worker.on('error', fail)
  worker.on('exit', () => fail(new Error('Capture worker exited')))
  worker.on('message', (message: FromWorker) => {
    if (stopped) return
    clearTimeout(heartbeat)
    heartbeat = setTimeout(
      () => fail(new Error('Capture worker timed out')),
      HEARTBEAT_TIMEOUT_MS,
    )
    switch (message.type) {
      case 'healthy':
        break
      case 'hidden':
        onHidden(message.count)
        break
      case 'page':
        onPage(message.state)
        break
      case 'resized':
        onResized()
        break
      case 'minimized':
        onMinimized(message.on)
        break
      case 'denied':
        if (matches(message.ticket) && message.revision === expected) revoke()
        break
      case 'output':
        receiveOutput(message)
        break
      case 'preview':
        void receivePreview(message)
        break
    }
  })

  return {
    get size() {
      return source
    },
    stop,
    revoke,
    hide: (rules) => post({ type: 'hiding', data: encodeHiding(rules) }),
    paint: (style) => post({ type: 'style', value: encodeStyle(style) }),
    pausePreview: (paused) => post({ type: 'pause-preview', paused }),
    output(session, sequence, size) {
      if (stopped || pending) return Promise.resolve(null)
      const ticket = { session, sequence }
      return new Promise((resolve) => {
        const timer = setTimeout(revoke, APPROVAL_TIMEOUT_MS)
        pending = { ticket, size, resolve, timer }
        post({ type: 'output', ticket, size, revision: expected })
      })
    },
    update(sourceId, revision, masks) {
      if (stopped || sourceId !== id || revision !== expected + 1) return false
      const data = encodeMasks(revision, masks)
      expected = revision
      post({ type: 'masks', data })
      // Ask again with the new masks, so an edit does not interrupt output.
      if (pending) {
        const { ticket, size } = pending
        post({ type: 'output', ticket, size, revision })
      }
      return true
    },
  }
}
