import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { VideoPlan } from '../../shared/video-plan'
import type { OutputSlot } from '../capture/window-capture'
import { logger } from '../logger'
import { videoArgs, type Sink } from './encoding'

export interface NativeRecorder {
  readonly ready: Promise<boolean>
  cover(): void
  arm(session: number): boolean
  pulse(session: number): void
  /** Writes nothing while paused. The approval stays as it is. */
  pause(on: boolean): void
  /** Resolves to true only when the file was finalized cleanly. */
  stop(): Promise<boolean>
}
export interface RecorderOptions {
  binary: string
  ffmpeg: string
  /** Null for shared outputs. */
  destination: string | null
  codec: Sink
  /** Capture this window's app. Omit for silent video. */
  audioWindow?: number
  /** Where shared sound plays. */
  speaker?: string
  video: VideoPlan
  requestFrame: (
    session: number,
    sequence: number,
  ) => Promise<OutputSlot | null>
  onFault: (reason: 'timeout', session: number) => void
  /** The process ended without being asked to. */
  onEnded: () => void
}

/** Keep in step with Recorder::Reason in native/recorder/main.cpp. */
const FAULTS = [
  'unknown',
  'no heartbeat',
  'no recent frame',
  'request unanswered',
  'texture unreadable',
  'protocol',
]
const STARTUP_TIMEOUT_MS = 10_000
const FINISH_TIMEOUT_MS = 12_500

/**
 * The native clock requests frames. JavaScript only routes permission and
 * texture names. A slot stays leased until the recorder's own D3D11 device has
 * finished its private copy.
 */
export function launchRecorder(options: RecorderOptions): NativeRecorder {
  const { requestFrame, onFault, onEnded } = options
  const child = spawn(
    options.binary,
    [
      options.ffmpeg,
      options.destination ?? '-',
      options.codec,
      ...videoArgs(options.video),
      ...(options.audioWindow ? [String(options.audioWindow)] : []),
      ...(options.speaker ? [options.speaker] : []),
    ],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
  )
  let online = false
  let stopping = false
  let done = false
  let session = 0
  const ready = Promise.withResolvers<boolean>()
  const closed = Promise.withResolvers<boolean>()
  const startup = setTimeout(() => child.kill(), STARTUP_TIMEOUT_MS)
  const leases = new Map<string, OutputSlot>()

  function send(line: string) {
    if (!child.stdin.destroyed && child.stdin.writable)
      child.stdin.write(line + '\n')
  }
  function cover() {
    session = 0
    send('C')
  }
  function fault(id: number, why: string) {
    if (session !== id || stopping) return
    logger.warn(`Output ${options.codec} covered itself:`, why)
    cover()
    onFault('timeout', id)
  }
  async function frame(id: number, sequence: number) {
    if (!session || session !== id || stopping) return
    const slot = await requestFrame(id, sequence)
    if (!slot) return fault(id, 'frame denied')
    // The session can change while the capture worker renders the frame.
    if (session !== id || stopping) return slot.release()
    leases.set(`${id}/${sequence}`, slot)
    send(`V ${id} ${sequence} ${slot.name}`)
  }

  child.stdin.on('error', () => child.kill())
  child.on('error', () => ready.resolve(false))
  child.on('close', (code) => {
    clearTimeout(startup)
    ready.resolve(false)
    for (const slot of leases.values()) slot.release()
    leases.clear()
    if (online && !stopping) onEnded()
    online = false
    closed.resolve(code === 0 && done)
  })
  createInterface({ input: child.stdout }).on('line', (line) => {
    const [type = '', a, b] = line.split(' ')
    const id = Number(a)
    const sequence = Number(b)
    switch (type) {
      case 'READY':
        clearTimeout(startup)
        online = true
        ready.resolve(true)
        break
      case 'REQUEST':
        frame(id, sequence).catch(() => fault(id, 'frame failed'))
        break
      case 'RELEASE': {
        const key = `${id}/${sequence}`
        leases.get(key)?.release()
        leases.delete(key)
        break
      }
      case 'FAULT':
        fault(id, FAULTS[sequence] ?? 'unknown')
        break
      case 'DONE':
        done = true
        break
      case 'ERROR':
        logger.error('Recorder error 0x' + id.toString(16))
        break
    }
  })

  return {
    ready: ready.promise,
    cover,
    arm(id) {
      if (!online || stopping) return false
      session = id
      send(`A ${id}`)
      return true
    },
    pulse(id) {
      if (id === session && online && !stopping) send(`H ${id}`)
    },
    pause(on) {
      if (online && !stopping) send(on ? 'Z 1' : 'Z 2')
    },
    async stop() {
      stopping = true
      session = 0
      send('S')
      const timeout = setTimeout(() => child.kill(), FINISH_TIMEOUT_MS)
      const ok = await closed.promise
      clearTimeout(timeout)
      return ok
    },
  }
}
