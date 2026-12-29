import { join } from 'node:path'
import { BrowserWindow, type Session } from 'electron'

/** The dashboard is offline by design: nothing it loads may reach a network. */
function lockDown(session: Session, devServer: string | undefined): void {
  const devHost = devServer ? new URL(devServer).host : null
  session.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    ({ url }, callback) =>
      callback({ cancel: devHost === null || new URL(url).host !== devHost }),
  )
  session.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  )
  session.setPermissionCheckHandler(() => false)
}

export function createMainWindow(devServer: string | undefined): BrowserWindow {
  const window = new BrowserWindow({
    width: 1250,
    height: 840,
    minWidth: 990,
    minHeight: 730,
    autoHideMenuBar: true,
    title: 'VopiShield',
    icon: join(import.meta.dirname, '../../resources/icon.png'),
    backgroundColor: '#101219',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // The preview and heartbeats must keep running behind other windows.
      backgroundThrottling: false,
    },
  })
  // The private review must not leak into someone's full-screen share.
  window.setContentProtection(true)
  const { webContents } = window
  lockDown(webContents.session, devServer)
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  webContents.on('will-navigate', (event) => event.preventDefault())
  // A reload would drop the preview in the middle of a recording.
  webContents.on('before-input-event', (event, { key, control }) => {
    if (key === 'F5' || (control && key.toLowerCase() === 'r'))
      event.preventDefault()
  })
  return window
}

export async function loadDashboard(
  window: BrowserWindow,
  devServer: string | undefined,
): Promise<void> {
  if (devServer) await window.loadURL(devServer)
  else
    await window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}
