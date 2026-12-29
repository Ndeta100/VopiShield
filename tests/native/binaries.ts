import { fileURLToPath } from 'node:url'

/** These tests drive the real Windows binaries from npm run build:native. */
export const windows = process.platform === 'win32'

const root = new URL('../../', import.meta.url)
export const built = (name: string) =>
  fileURLToPath(new URL('build/' + name, root))
export const ffmpeg = fileURLToPath(
  new URL('node_modules/ffmpeg-static/ffmpeg.exe', root),
)
