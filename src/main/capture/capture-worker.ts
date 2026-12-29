import { createRequire } from 'node:module'
import { parentPort, workerData } from 'node:worker_threads'
import type { PageState } from '../../shared/ipc'
import type { CaptureWorkerData, FromWorker, ToWorker } from './messages'

/** Command numbers understood by native/capture/addon.cpp. */
const Command = {
  stop: 0,
  start: 1,
  poll: 2,
  release: 3,
  configure: 4,
  output: 5,
  resize: 6,
  hide: 7,
  style: 8,
} as const

const POLL_INTERVAL_MS = 33
const HEALTH_INTERVAL_MS = 200
/** Sent instead of a count when Windows cannot read text here. */
const CANNOT_READ = 0xffffffff

const { hwnd, addon, hiding, style } = workerData as CaptureWorkerData
const capture = createRequire(import.meta.url)(addon) as (
  command: number,
  value: number | Buffer,
) => Buffer
const port = parentPort!
const post = (message: FromWorker) => port.postMessage(message)

/** The order of Capture::PageState in capture.hpp. */
const PAGE_STATES: PageState[] = ['none', 'unprotected', 'found', 'missing']
let page = 0
function reportPage(state: number) {
  if (state === page) return
  page = state
  post({ type: 'page', state: PAGE_STATES[state] ?? 'missing' })
}

let resized = 0
let minimized = false
function reportWindow(times: number, away: boolean) {
  if (times !== resized) post({ type: 'resized' })
  resized = times
  if (away !== minimized) post({ type: 'minimized', on: away })
  minimized = away
}

/** Mirrors struct Packet in addon.cpp. A zero handle means no texture. */
function decode(packet: Buffer) {
  reportPage(packet.readUInt32LE(44))
  reportWindow(packet.readUInt32LE(48), packet.readUInt32LE(52) !== 0)
  if (!packet.readBigUInt64LE(16)) return null
  return {
    width: packet.readUInt32LE(0),
    height: packet.readUInt32LE(4),
    slot: packet.readUInt32LE(8),
    revision: packet.readUInt32LE(12),
    handle: packet.subarray(16, 24),
    name: packet.subarray(24, 40).toString('hex'),
    hidden: packet.readUInt32LE(40),
  }
}

/** Width and height packed into one number, as the addon expects. */
let outputSize = 0
let transferring = false
let previewPaused = false
// Static windows can legitimately produce no frames. Report successful polls
// separately so a stuck driver or worker cannot look like an idle window.
let lastHealth = 0

let hiddenCount: number | null = 0
function reportHidden(count: number) {
  const value = count === CANNOT_READ ? null : count
  if (value === hiddenCount) return
  hiddenCount = value
  post({ type: 'hidden', count: value })
}
/** Frames keep the last warning: they always count zero without a reader. */
function reportFrame(count: number) {
  if (hiddenCount !== null) reportHidden(count)
}

// The rules come first, so the first frame is already checked.
capture(Command.style, style)
capture(Command.hide, Buffer.from(hiding))
reportHidden(capture(Command.start, hwnd).readUInt32LE(40))
const timer = setInterval(() => {
  if (transferring || previewPaused) return
  const texture = decode(capture(Command.poll, 0))
  const now = performance.now()
  if (!texture) {
    if (now - lastHealth > HEALTH_INTERVAL_MS) {
      post({ type: 'healthy' })
      lastHealth = now
    }
    return
  }
  lastHealth = now
  transferring = true
  const { width, height, slot, revision, handle } = texture
  reportFrame(texture.hidden)
  post({ type: 'preview', width, height, slot, revision, handle })
}, POLL_INTERVAL_MS)

port.on('message', (message: ToWorker) => {
  switch (message.type) {
    case 'stop':
      clearInterval(timer)
      capture(Command.stop, 0)
      port.close()
      break
    case 'sent':
      transferring = false
      break
    case 'pause-preview':
      previewPaused = message.paused
      break
    case 'output': {
      const { ticket } = message
      const size = message.size.width * 0x10000 + message.size.height
      if (size !== outputSize) {
        capture(Command.resize, size)
        outputSize = size
      }
      const texture = decode(capture(Command.output, message.revision))
      if (!texture)
        return post({ type: 'denied', ticket, revision: message.revision })
      const { width, height, slot, revision, name } = texture
      post({ type: 'output', ticket, width, height, slot, revision, name })
      break
    }
    case 'masks':
      capture(Command.configure, Buffer.from(message.data))
      break
    case 'hiding':
      hiddenCount = 0
      reportHidden(
        capture(Command.hide, Buffer.from(message.data)).readUInt32LE(40),
      )
      break
    case 'style':
      capture(Command.style, message.value)
      break
    case 'release':
      capture(Command.release, message.slot)
      break
  }
})
