const {
  names: encoderNames,
  selectEncoder,
  videoArgs,
} = require('./encoding.cjs')
const {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  ipcMain,
} = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const test = process.argv.includes('--shield-test')
const captureWindow = require('./capture.cjs')
const launch = require('./guard.cjs')
const launchRecorder = require('./recorder.cjs')
let nativeRecorder,
  file,
  win,
  choices = [],
  capture,
  guard
function handle(name, fn) {
  ipcMain.handle(name, (e, ...args) => {
    if (e.senderFrame !== win.webContents.mainFrame)
      throw Error('Unexpected sender')
    return fn(...args)
  })
}
function closeFile() {
  const target = file
  file = undefined
  if (target) fs.closeSync(target)
}
app
  .whenReady()
  .then(async () => {
    win = new BrowserWindow({
      width: 1250,
      height: 840,
      minWidth: 990,
      minHeight: 730,
      autoHideMenuBar: true,
      title: 'VopiShield',
      backgroundColor: '#101219',
      show: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    })
    const wc = win.webContents
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-navigate', (e) => e.preventDefault())
    wc.session.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
      (_, cb) => cb({ cancel: true }),
    )
    wc.session.setPermissionRequestHandler((_, p, cb) => cb(false))
    handle('windows', async () => {
      choices = (
        await desktopCapturer.getSources({
          types: ['window'],
          thumbnailSize: { width: 0, height: 0 },
        })
      ).filter(
        (s) => s.id.startsWith('window:') && s.id !== win.getMediaSourceId(),
      )
      return choices.map((s) => s.name)
    })
    let windowId = null
    let route = null
    function revoke() {
      route = null
      nativeRecorder?.cover()
      capture?.revoke()
    }
    function disconnect() {
      revoke()
      capture?.stop()
      capture = null
      windowId = null
    }
    wc.on('render-process-gone', () => {
      disconnect()
      nativeRecorder?.stop()
      nativeRecorder = null
      closeFile()
    })
    wc.on('destroyed', disconnect)
    handle('disconnect', disconnect)
    handle('masks', (id, version, masks) => {
      if (nativeRecorder || file || !capture || !guard.status.online)
        return false
      return capture.update(id, version, masks)
    })
    handle('select', (i, id) => {
      if (
        nativeRecorder ||
        file ||
        !guard.status.online ||
        !Number.isSafeInteger(id) ||
        id < 1
      )
        return false
      const source = Number.isInteger(i) ? choices[i] : null
      choices = []
      const hwnd = Number(/^window:([1-9]\d*):/.exec(source?.id)?.[1])
      if (!Number.isSafeInteger(hwnd) || hwnd > 0xffffffff) return false
      disconnect()
      windowId = String(hwnd)
      capture = captureWindow(wc, hwnd, id, () => {
        disconnect()
        guard.request('C')
        if (!wc.isDestroyed()) wc.send('capture-lost', id)
      })
      return true
    })
    function fault(reason, session) {
      revoke()
      if (reason === 'offline') disconnect()
      if (!wc.isDestroyed()) wc.send('cover', reason, session)
    }
    guard = launch(fault)
    await guard.request('C')
    handle('status', () => guard.status)
    handle('cover', () => {
      revoke()
      return guard.request('C')
    })
    handle('preview', async (demo) => {
      revoke()
      if (Boolean(demo) === Boolean(capture)) return null
      const id = demo === true ? '0' : windowId
      if (id === null) return null
      const result = await guard.request('P ' + id)
      if (result?.type !== 'PREVIEW') return null
      route = { session: result.value, source: capture, armed: false }
      return result.value
    })
    const valid = (n) => Number.isSafeInteger(n) && n > 0
    handle('arm', async (session) => {
      const current = route
      if (
        !(nativeRecorder || file) ||
        !valid(session) ||
        current?.session !== session ||
        current.source !== capture
      )
        return false
      const result = await guard.request('A ' + session)
      if (
        route !== current ||
        result?.type !== 'ARMED' ||
        result.value !== session
      )
        return false
      if (current.source && !nativeRecorder?.arm(session)) return false
      current.armed = true
      return true
    })
    handle('pulse', (session) => {
      if (route?.armed && route.session === session)
        nativeRecorder?.pulse(session)
    })
    async function frame(session, seq, height) {
      const current = route
      if (
        !(file || nativeRecorder) ||
        !valid(session) ||
        !valid(seq) ||
        !current?.armed ||
        current.session !== session ||
        current.source !== capture
      )
        return false
      const result = await guard.request('F ' + session + ' ' + seq)
      if (route !== current || result?.type !== 'FRAME' || result.value !== seq)
        return false
      // Only the synthetic slide can use the renderer's local pixels.
      if (!current.source) return true
      const slot = await current.source.output(session, seq, height)
      if (!slot) return false
      if (current !== route || !guard.status.online) {
        slot.release()
        return false
      }
      return slot
    }
    handle('frame', (session, seq) =>
      file && !capture ? frame(session, seq) : false,
    )
    const sample = path.join(
      app.getPath('temp'),
      'VopiShield-test-' + Date.now() + '.webm',
    )
    handle('begin', async (native, settings) => {
      const args = native ? videoArgs(settings) : []
      const selected = capture
      if (file || nativeRecorder || !!native !== !!selected)
        throw Error('Already recording')
      const extension = native ? '.mp4' : '.webm'
      const webm = { name: 'WebM video (CPU)', extensions: ['webm'] }
      const dest = test
        ? sample.slice(0, -5) + extension
        : (
            await dialog.showSaveDialog(win, {
              title: 'Save a new video file',
              defaultPath: path.join(
                app.getPath('videos'),
                'VopiShield-' + Date.now() + extension,
              ),
              filters: native
                ? [{ name: 'MP4 video (H.264)', extensions: ['mp4'] }, webm]
                : [webm],
            })
          ).filePath
      if (!dest) return false
      const codec = native ? await selectEncoder(dest, undefined, args) : null
      if (
        file ||
        nativeRecorder ||
        selected !== capture ||
        (!native && !dest.toLowerCase().endsWith('.webm'))
      )
        throw Error('Choose a new WebM file')
      if (native) {
        const recorder = launchRecorder(
          dest,
          (session, seq) => frame(session, seq, settings.height),
          fault,
          codec,
          args,
        )
        nativeRecorder = recorder
        if (!(await recorder.ready) || nativeRecorder !== recorder) {
          if (nativeRecorder === recorder) nativeRecorder = null
          await recorder.stop()
          throw Error('Native recorder unavailable')
        }
        if (test) console.log('Recording with', encoderNames[codec], settings)
        return {
          encoder: encoderNames[codec],
          format: codec === 'vp8' ? 'WebM' : 'MP4',
        }
      }
      file = fs.openSync(dest, 'wx')
      return true
    })
    handle('write', (data) => {
      if (
        !file ||
        !(data instanceof ArrayBuffer) ||
        data.byteLength > 32 * 1024 * 1024
      )
        throw Error('Invalid chunk')
      const b = Buffer.from(data)
      for (let i = 0; i < b.length;) {
        const n = fs.writeSync(file, b, i, b.length - i)
        if (!n) throw Error('Incomplete write')
        i += n
      }
    })
    handle('finish', async () => {
      revoke()
      if (nativeRecorder) {
        const ok = await nativeRecorder.stop()
        nativeRecorder = null
        return ok
      }
      closeFile()
      return true
    })
    win.on('close', (e) => {
      if (
        (file || nativeRecorder) &&
        !test &&
        dialog.showMessageBoxSync(win, {
          message:
            'Recording in progress. Stop recording before closing to finish the video.',
          buttons: ['Keep recording', 'Exit anyway'],
        }) === 0
      )
        e.preventDefault()
    })
    wc.on('before-input-event', (e, k) => {
      if (k.key === 'F5' || (k.control && k.key.toLowerCase() === 'r'))
        e.preventDefault()
    })
    await win.loadFile(path.join(__dirname, '../out/index.html'))
    if (test)
      await require('./smoke.cjs')(win, sample, guard, (value) =>
        capture.pausePreview(value),
      )
  })
  .catch((err) => {
    console.error(err)
    app.exit(1)
  })
app.on('window-all-closed', () => app.quit())
app.on('will-quit', () => {
  nativeRecorder?.stop()
  guard?.close()
  closeFile()
})
