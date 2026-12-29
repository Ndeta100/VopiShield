import { app } from 'electron'
import electronUpdater from 'electron-updater'
import type { UpdateResult } from '../shared/ipc'
import { logger } from './logger'

/**
 * Checks GitHub Releases, only when the user asks. This is the app's single
 * network request. An update is verified against its published checksum and
 * installed on the next exit, never during a recording.
 */
export async function checkForUpdate(
  recording: () => boolean,
): Promise<UpdateResult> {
  if (!app.isPackaged || recording()) return { status: 'unavailable' }
  const { autoUpdater } = electronUpdater
  autoUpdater.logger = null
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowDowngrade = false
  try {
    const result = await autoUpdater.checkForUpdates()
    if (!result?.isUpdateAvailable) return { status: 'current' }
    await autoUpdater.downloadUpdate()
    return { status: 'downloaded', version: result.updateInfo.version }
  } catch (error) {
    logger.warn('Update check failed:', (error as { code?: string }).code)
    return { status: 'failed' }
  }
}
