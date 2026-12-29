import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname } from 'node:path'
import { Readable } from 'node:stream'
import { protocol, type Session } from 'electron'
import { parseRange } from './range'

const SCHEME = 'vopi-recording'

/** Must run before the app is ready. */
export function registerRecordingScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { stream: true } },
  ])
}

/**
 * Lets the dashboard play the last finished recording and nothing else. The
 * address is ignored, so it can never ask for another file.
 */
export function serveRecording(
  session: Session,
  lastFile: () => string | null,
): void {
  session.protocol.handle(SCHEME, async (request) => {
    const file = lastFile()
    if (!file) return new Response(null, { status: 404 })
    const info = await stat(file).catch(() => null)
    if (!info?.isFile()) return new Response(null, { status: 404 })
    const range = parseRange(request.headers.get('range'), info.size)
    if (!range) return new Response(null, { status: 416 })
    const { start, end } = range
    const body = Readable.toWeb(createReadStream(file, { start, end }))
    return new Response(body as ReadableStream<Uint8Array>, {
      status: request.headers.has('range') ? 206 : 200,
      headers: {
        'content-type': extname(file) === '.webm' ? 'video/webm' : 'video/mp4',
        'content-length': String(end - start + 1),
        'content-range': `bytes ${start}-${end}/${info.size}`,
        'accept-ranges': 'bytes',
        'cache-control': 'no-store',
      },
    })
  })
}
