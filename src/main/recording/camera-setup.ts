import { execFile } from 'node:child_process'
import { dialog, type BrowserWindow } from 'electron'
import { logger } from '../logger'

/** Exit codes of VopiCameraSetup.exe. */
const Status = {
  ready: 0,
  declined: 2,
  missing: 10,
  outdated: 11,
  unsupported: 12,
} as const

function run(setup: string, action: string): Promise<number> {
  return new Promise((resolve) => {
    execFile(setup, [action], { windowsHide: true }, (error) => {
      if (!error) resolve(Status.ready)
      else resolve(typeof error.code === 'number' ? error.code : -1)
    })
  })
}

/**
 * Makes sure Windows can load the camera component. Installing it needs an
 * administrator, so it only happens after the user agrees here and in the
 * Windows prompt. Resolves to true when the camera can start.
 */
export async function prepareCamera(
  parent: BrowserWindow,
  setup: string,
): Promise<boolean> {
  const status = await run(setup, 'status')
  if (status === Status.ready) return true
  if (status === Status.unsupported) {
    await dialog.showMessageBox(parent, {
      type: 'info',
      message: 'The camera needs Windows 11.',
      detail: 'Use the live window instead. It works on Windows 10 too.',
    })
    return false
  }
  if (status !== Status.missing && status !== Status.outdated)
    throw new Error(`Camera setup failed: ${status}`)

  const update = status === Status.outdated
  const { response } = await dialog.showMessageBox(parent, {
    type: 'question',
    message: update
      ? 'Update VopiShield Camera?'
      : 'Install VopiShield Camera?',
    detail:
      'Windows will ask for administrator approval once. The camera shows only what you approve here, and a dark cover the rest of the time. Uninstalling VopiShield removes it.',
    buttons: [update ? 'Update' : 'Install', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
  })
  if (response !== 0) return false
  const result = await run(setup, 'request-install')
  logger.info('Camera setup finished with', result)
  if (result === Status.declined) return false
  if (result !== Status.ready) throw new Error(`Camera setup failed: ${result}`)
  return true
}
