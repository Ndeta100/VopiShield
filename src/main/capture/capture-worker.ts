import { createRequire } from 'node:module'
import { parentPort, workerData } from 'node:worker_threads'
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
} as const

const POLL_INTERVAL_MS = 33
const HEALTH_INTERVAL_MS = 200

const { hwnd, addon } = workerData as CaptureWorkerData
const capture = createRequire(import.meta.url)(addon) as (
  command: number,
  value: number | Buffer,
) => Buffer
const port = parentPort!
const post = (message: FromWorker) => port.postMessage(message)

/** Mirrors struct Packet in addon.cpp. A zero handle means no texture. */
function decode(packet: Buffer) {
  if (!packet.readBigUInt64LE(16)) return null
  return {
    width: packet.readUInt32LE(0),
    height: packet.readUInt32LE(4),
    slot: packet.readUInt32LE(8),
    revision: packet.readUInt32LE(12),
    handle: packet.subarray(16, 24),
    name: packet.subarray(24, 40).toString('hex'),
  }
}

/** Width and height packed into one number, as the addon expects. */
let outputSize = 0
let transferring = false
let previewPaused = false
// Static windows can legitimately produce no frames. Report successful polls
// separately so a stuck driver or worker cannot look like an idle window.
let lastHealth = 0

capture(Command.start, hwnd)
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
    case 'release':
      capture(Command.release, message.slot)
      break
  }
})
