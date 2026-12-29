import { join } from 'node:path'
import { app } from 'electron'

export interface NativePaths {
  guard: string
  recorder: string
  capture: string
  cameraSetup: string
  ffmpeg: string
}

/** Native binaries sit outside the ASAR archive so Windows can load them. */
export function nativePaths(): NativePaths {
  const root = app.isPackaged
    ? join(process.resourcesPath, 'native')
    : join(app.getAppPath(), 'build')
  return {
    guard: join(root, 'VopiShieldGuard.exe'),
    recorder: join(root, 'VopiRecorder.exe'),
    capture: join(root, 'VopiCapture.node'),
    cameraSetup: join(root, 'VopiCameraSetup.exe'),
    ffmpeg: app.isPackaged
      ? join(root, 'ffmpeg.exe')
      : join(app.getAppPath(), 'node_modules/ffmpeg-static/ffmpeg.exe'),
  }
}
