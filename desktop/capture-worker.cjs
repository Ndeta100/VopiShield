const { parentPort, workerData } = require('node:worker_threads')
const capture = require('../build/VopiCapture.node')
const [stop, start, poll, release, configure, output, resize] = [
  0, 1, 2, 3, 4, 5, 6,
]
let outputHeight = 720
let transferring = false,
  previewPaused = false
// Static windows can legitimately produce no frames. Report successful polls
// separately so a stuck driver or worker cannot look like an idle window.
let lastHealth = 0
capture(start, workerData)
const timer = setInterval(() => {
  if (transferring || previewPaused) return
  const packet = capture(poll, 0)
  if (!packet.readBigUInt64LE(16)) {
    if (performance.now() - lastHealth > 200) {
      parentPort.postMessage({ healthy: true })
      lastHealth = performance.now()
    }
    return
  }
  lastHealth = performance.now()
  transferring = true
  postTexture(packet)
}, 33)
function postTexture(packet, ticket = null) {
  parentPort.postMessage({
    ticket,
    width: packet.readUInt32LE(0),
    height: packet.readUInt32LE(4),
    slot: packet.readUInt32LE(8),
    version: packet.readUInt32LE(12),
    handle: ticket ? undefined : packet.subarray(16, 24),
    name: ticket ? packet.subarray(24, 40).toString('hex') : undefined,
  })
}
parentPort.on('message', (message) => {
  if (message === 'stop') {
    clearInterval(timer)
    capture(stop, 0)
    parentPort.close()
  } else if (message === 'sent') transferring = false
  else if (message.previewPaused !== undefined)
    previewPaused = message.previewPaused
  else if (message.ticket) {
    if (message.height !== outputHeight) {
      capture(resize, message.height)
      outputHeight = message.height
    }
    const packet = capture(output, message.version)
    if (!packet.readBigUInt64LE(16))
      parentPort.postMessage({ ticket: message.ticket, denied: true })
    else postTexture(packet, message.ticket)
  } else if (message.masks) capture(configure, Buffer.from(message.masks))
  else capture(release, message)
})
