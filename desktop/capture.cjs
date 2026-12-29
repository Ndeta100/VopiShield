const { Worker } = require('node:worker_threads')
const { sharedTexture } = require('electron')
const { encodeMasks } = require('./masks.cjs')
const path = require('node:path')

module.exports = function captureWindow(wc, hwnd, id, onLoss) {
  const worker = new Worker(path.join(__dirname, 'capture-worker.cjs'), {
    workerData: hwnd,
  })
  let expected = 0
  let pending = null
  function revoke() {
    if (pending) {
      const { resolve, timer } = pending
      pending = null
      clearTimeout(timer)
      resolve(false)
    }
  }
  function output(session, seq, height) {
    if (stopped || pending) return Promise.resolve(false)
    return new Promise((resolve) => {
      pending = {
        session,
        seq,
        height,
        resolve,
        timer: setTimeout(revoke, 250),
      }
      worker.postMessage({
        ticket: { session, seq },
        height,
        version: expected,
      })
    })
  }
  let stopped = false,
    heartbeat
  const stop = () => {
    if (stopped) return
    stopped = true
    revoke()
    clearTimeout(deadline)
    clearTimeout(heartbeat)
    worker.postMessage('stop')
  }
  function fail(error) {
    if (stopped) return
    stop()
    console.error('Window capture stopped:', error.message)
    onLoss(id)
  }
  const deadline = setTimeout(() => fail(Error('No first frame')), 6000)
  worker.on('error', fail)
  worker.on('exit', () => fail(Error('Capture worker exited')))
  worker.on(
    'message',
    async ({
      width,
      height,
      slot,
      handle,
      healthy,
      version,
      ticket,
      name,
      denied,
    }) => {
      if (stopped) return
      clearTimeout(heartbeat)
      heartbeat = setTimeout(
        () => fail(Error('Capture worker timed out')),
        1250,
      )
      if (healthy) return
      const request =
        ticket &&
        pending?.session === ticket.session &&
        pending.seq === ticket.seq
          ? pending
          : null
      if (denied) {
        if (request) revoke()
        return
      }
      if (
        version !== expected ||
        (ticket &&
          (!request ||
            width !== (request.height * 16) / 9 ||
            height !== request.height ||
            slot < 3)) ||
        (!ticket && slot >= 3)
      ) {
        if (request) revoke()
        worker.postMessage(slot)
        if (!ticket) worker.postMessage('sent')
        return
      }
      if (request) {
        clearTimeout(request.timer)
        pending = null
        request.resolve({
          name,
          release() {
            if (!stopped) worker.postMessage(slot)
          },
        })
        return
      }
      let texture
      try {
        texture = sharedTexture.importSharedTexture({
          textureInfo: {
            pixelFormat: 'bgra',
            codedSize: { width, height },
            handle: { ntHandle: Buffer.from(handle) },
          },
          allReferencesReleased() {
            if (!stopped) worker.postMessage(slot)
          },
        })
        await sharedTexture.sendSharedTexture(
          { frame: wc.mainFrame, importedSharedTexture: texture },
          id,
          version,
        )
        clearTimeout(deadline)
        if (!stopped) worker.postMessage('sent')
      } catch (error) {
        fail(error)
      } finally {
        texture?.release()
      }
    },
  )
  return {
    stop,
    pausePreview(previewPaused) {
      worker.postMessage({ previewPaused })
    },
    output,
    revoke,
    update(source, version, masks) {
      if (stopped || source !== id || version !== expected + 1) return false
      const data = encodeMasks(version, masks)
      revoke()
      expected = version
      worker.postMessage({ masks: data })
      return true
    },
  }
}
