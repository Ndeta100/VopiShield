import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, dialog, shell, type BrowserWindow } from 'electron'
import { createAssistant } from './assistant/create'
import { ToolRunner } from './assistant/tool-runner'
import type { CaptureWorkerData } from './capture/messages'
import createCaptureWorker from './capture/capture-worker?nodeWorker'
import { encodeHiding, encodeStyle } from './capture/hiding-packet'
import { startWindowCapture } from './capture/window-capture'
import { launchGuard, type GuardClient } from './guard/guard-client'
import { Heartbeat } from './heartbeat'
import { registerIpc, sendEvent } from './ipc'
import { LastRun } from './last-run'
import { logger } from './logger'
import { nativePaths } from './paths'
import { prepareCamera } from './recording/camera-setup'
import { openDemoFile } from './recording/demo-file'
import { createProbe, selectEncoder } from './recording/encoding'
import { launchRecorder } from './recording/native-recorder'
import { registerRecordingScheme, serveRecording } from './recording/playback'
import { Trimmer } from './recording/trimmer'
import { SpeakerList } from './recording/speakers'
import { StudioSession } from './studio-session'
import { createMainWindow, loadDashboard } from './window'
import { WindowPicker } from './window-picker'

// Neither the smoke test nor a dev server can be enabled in a shipped build.
const smokeTest = !app.isPackaged && process.argv.includes('--shield-test')
const devServer = app.isPackaged
  ? undefined
  : process.env['ELECTRON_RENDERER_URL']
const smokeDirectory = smokeTest
  ? mkdtempSync(join(app.getPath('temp'), 'vopishield-smoke-'))
  : null
// Keep tests away from the user's settings and from a running copy of the app.
if (smokeDirectory) app.setPath('userData', join(smokeDirectory, 'profile'))

// The smoke test plays OpenAI itself and fills in its addresses. Until then
// they lead nowhere, so a test can never reach a real account.
const testAccount = {
  endpoints: {
    issuer: '',
    authorize: '',
    token: '',
    revoke: '',
    keys: '',
    api: '',
  },
  openUrl: async (url: string) => void (await fetch(url)),
}
if (smokeTest)
  process.env['VOPISHIELD_PIPE'] = `\\\\.\\pipe\\vopishield-test-${process.pid}`

registerRecordingScheme()

let window: BrowserWindow | null = null
let guard: GuardClient | null = null
let studio: StudioSession | null = null
let trimmer: Trimmer | null = null
let lastRun: LastRun | null = null

async function chooseDestination(
  parent: BrowserWindow,
  native: boolean,
): Promise<string | null> {
  const extension = native ? 'mp4' : 'webm'
  if (smokeDirectory) return join(smokeDirectory, `sample.${extension}`)
  const webm = { name: 'WebM video (CPU)', extensions: ['webm'] }
  const { canceled, filePath } = await dialog.showSaveDialog(parent, {
    title: 'Save a new video file',
    defaultPath: join(
      app.getPath('videos'),
      `VopiShield-${Date.now()}.${extension}`,
    ),
    filters: native
      ? [{ name: 'MP4 video (H.264)', extensions: ['mp4'] }, webm]
      : [webm],
  })
  return canceled || !filePath ? null : filePath
}

function createStudio(
  parent: BrowserWindow,
  guardClient: GuardClient,
): StudioSession {
  const paths = nativePaths()
  return new StudioSession({
    guard: guardClient,
    openDemoFile,
    onFileFinished: () => lastRun?.recordingTo(null),
    prepareCamera: () => prepareCamera(parent, paths.cameraSetup),
    chooseDestination: (native) => chooseDestination(parent, native),
    selectEncoder: (destination, planOf) =>
      selectEncoder(
        destination,
        createProbe(paths.recorder, paths.ffmpeg, planOf),
      ),
    startCapture: (hwnd, id, hiding, style, onLoss, onResized) => {
      const workerData: CaptureWorkerData = {
        hwnd,
        addon: paths.capture,
        hiding: encodeHiding(hiding),
        style: encodeStyle(style),
      }
      const worker = createCaptureWorker({ workerData })
      return startWindowCapture(worker, parent.webContents, id, {
        onLoss,
        onHidden: (count) => sendEvent(parent, 'hidden', count),
        onPage: (state) => sendEvent(parent, 'page', state),
        onResized: () => {
          logger.info('The window has a new size')
          onResized()
        },
        onMinimized: (on) => {
          logger.info(on ? 'The window is minimized' : 'The window is back')
          sendEvent(parent, 'minimized', on)
        },
      })
    },
    startRecorder: (options) => {
      logger.info('Output with', options.codec, options.video)
      if (options.destination) lastRun?.recordingTo(options.destination)
      return launchRecorder({
        ...options,
        binary: paths.recorder,
        ffmpeg: paths.ffmpeg,
      })
    },
    notifyCover: (reason, session) =>
      sendEvent(parent, 'cover', reason, session),
    notifyEnded: (target) => sendEvent(parent, 'ended', target),
    notifyCaptureLost: (id) => sendEvent(parent, 'capture-lost', id),
  })
}

function confirmClose(parent: BrowserWindow, session: StudioSession): void {
  parent.on('close', (event) => {
    if (!session.recording || smokeTest) return
    const choice = dialog.showMessageBoxSync(parent, {
      message:
        'An output is still running. Stop it before closing, so that a recording can finish.',
      buttons: ['Keep running', 'Exit anyway'],
    })
    if (choice === 0) event.preventDefault()
  })
}

const CRASH_WINDOW_MS = 60_000

/** Finalizes the recording, then reopens the dashboard covered and idle. */
function recoverFromCrash(
  parent: BrowserWindow,
  session: StudioSession,
  tools: ToolRunner,
): Heartbeat {
  let lastCrash = -Infinity
  const { webContents } = parent
  const heartbeat = new Heartbeat(
    () => sendEvent(parent, 'ping'),
    () => {
      // Someone who debugs the dashboard may stop it for as long as they like.
      if (webContents.isDestroyed() || webContents.isDevToolsOpened()) return
      if (webContents.isLoadingMainFrame()) return
      logger.error('The dashboard does not answer')
      // Ending its process reports it as gone, and the steps below follow.
      const id = webContents.getOSProcessId()
      if (id) process.kill(id)
      else recover('hung')
    },
  )
  parent.on('closed', () => heartbeat.stop())
  webContents.on('render-process-gone', (_event, { reason }) => recover(reason))
  return heartbeat

  function recover(reason: string) {
    logger.error('Renderer stopped:', reason)
    heartbeat.alive()
    tools.reset()
    session.disconnect()
    const finished = session.finishAll()
    if (reason === 'clean-exit') return
    const now = performance.now()
    const repeated = now - lastCrash < CRASH_WINDOW_MS
    lastCrash = now
    void finished.then(async () => {
      if (parent.isDestroyed()) return
      if (!repeated) {
        await loadDashboard(parent, devServer)
        // The new page can stay without a picture until the window is shown again.
        if (!parent.isDestroyed() && !parent.isMinimized()) {
          parent.hide()
          parent.showInactive()
        }
        return
      }
      // Nothing is left to watch. It would only report the same end again.
      heartbeat.stop()
      await dialog.showMessageBox(parent, {
        type: 'error',
        message: 'VopiShield keeps stopping. Any recording was closed.',
      })
      app.quit()
    })
  }
}

/** Windows closed the app without a word, so say it now. */
async function reportCrash(
  parent: BrowserWindow,
  recording: string | null,
): Promise<void> {
  logger.error('The last run ended unexpectedly')
  const { response } = await dialog.showMessageBox(parent, {
    type: 'warning',
    message: 'VopiShield closed unexpectedly last time.',
    detail: recording
      ? `Your recording was saved up to that moment:\n${recording}`
      : 'No recording was running.',
    buttons: recording ? ['OK', 'Show recording'] : ['OK'],
  })
  if (response === 1 && recording) shell.showItemInFolder(recording)
}

async function start(): Promise<void> {
  await app.whenReady()
  const run = new LastRun(join(app.getPath('userData'), 'running'))
  lastRun = run
  const main = createMainWindow(devServer)
  window = main

  // A guard fault can arrive before the session exists: nothing to cover yet.
  const guardClient = launchGuard(nativePaths().guard, (reason, session) => {
    logger.warn('Guard event:', reason)
    studio?.fault(reason, session)
  })
  guard = guardClient
  const session = createStudio(main, guardClient)
  studio = session

  const tools = new ToolRunner((id, call) => sendEvent(main, 'tool', id, call))
  trimmer = new Trimmer(
    nativePaths().ffmpeg,
    () => session.lastFile,
    (file) => session.replaceLastFile(file),
    (share) => sendEvent(main, 'trimmed', share),
  )
  serveRecording(main.webContents.session, () => session.lastFile)
  const heartbeat = recoverFromCrash(main, session, tools)
  main.webContents.on('destroyed', () => session.disconnect())
  confirmClose(main, session)
  registerIpc(
    main,
    session,
    guardClient,
    new WindowPicker(),
    new SpeakerList(nativePaths().recorder),
    () => heartbeat.alive(),
    await createAssistant({
      runTool: (call) => tools.run(call),
      onChange: (state) => sendEvent(main, 'assistant', state),
      ...(smokeTest ? { test: testAccount } : {}),
    }),
    tools,
    trimmer,
  )

  await guardClient.request('C')
  await loadDashboard(main, devServer)
  if (run.crashed && !smokeTest) void reportCrash(main, run.recording)

  if (smokeDirectory) {
    const script = join(app.getAppPath(), 'tests/e2e/smoke.mjs')
    const { default: run } = (await import(pathToFileURL(script).href)) as {
      default: (context: object) => Promise<void>
    }
    await run({
      window: main,
      guard: guardClient,
      directory: smokeDirectory,
      ffmpeg: nativePaths().ffmpeg,
      openAi: testAccount.endpoints,
      pausePreview: (paused: boolean) => session.pausePreview(paused),
    })
  }
}

// A second copy could not register the emergency shortcut.
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => {
    // The recorder finalizes its file by itself once its input pipe closes.
    trimmer?.cancel()
    void studio?.finishAll()
    guard?.close()
    lastRun?.end()
  })
  start().catch((error: unknown) => {
    logger.error(error)
    app.exit(1)
  })
} else {
  app.quit()
}
