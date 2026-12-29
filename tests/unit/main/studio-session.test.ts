import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { OutputSlot } from '../../../src/main/capture/window-capture'
import type { GuardReply } from '../../../src/main/guard/guard-client'
import {
  StudioSession,
  type StudioDependencies,
} from '../../../src/main/studio-session'
import { DEFAULT_VIDEO_SETTINGS } from '../../../src/shared/schemas'

type RecorderOptions = Parameters<StudioDependencies['startRecorder']>[0]

/** Follows the native protocol, with an optional delay on the next reply. */
function setup() {
  let session = 0
  let hold: Promise<void> | null = null
  const status = { online: true, shortcut: true }
  const request = vi.fn(async (command: string): Promise<GuardReply | null> => {
    const wait = hold
    hold = null
    const [type, id, sequence] = command.split(' ')
    const reply = {
      C: { type: 'OK', value: 0 },
      P: { type: 'PREVIEW', value: type === 'P' ? ++session : 0 },
      A: { type: 'ARMED', value: Number(id) },
      F: { type: 'FRAME', value: Number(sequence) },
    }[type!]
    await wait
    return reply ?? null
  })
  const slot = { name: 'texture', release: vi.fn<() => void>() }
  const capture = {
    stop: vi.fn(),
    revoke: vi.fn(),
    pausePreview: vi.fn(),
    update: vi.fn(() => true),
    output: vi.fn((): Promise<OutputSlot | null> => Promise.resolve(slot)),
  }
  const recorder = {
    ready: Promise.resolve(true),
    cover: vi.fn(),
    arm: vi.fn(() => true),
    pulse: vi.fn(),
    stop: vi.fn(() => Promise.resolve(true)),
  }
  const file = { write: vi.fn(), close: vi.fn() }
  let options: RecorderOptions | undefined
  let loseCapture = () => {}
  const deps = {
    guard: { request, status },
    startCapture: vi.fn((_hwnd: number, _id: number, onLoss: () => void) => {
      loseCapture = onLoss
      return capture
    }),
    startRecorder: vi.fn((value: RecorderOptions) => {
      options = value
      return recorder
    }),
    chooseDestination: vi.fn((native: boolean): Promise<string | null> =>
      Promise.resolve(native ? 'clip.mp4' : 'clip.webm'),
    ),
    selectEncoder: vi.fn(() => Promise.resolve('x264' as const)),
    openDemoFile: vi.fn(() => file),
    notifyCover: vi.fn(),
    notifyCaptureLost: vi.fn(),
  } satisfies StudioDependencies
  const studio = new StudioSession(deps)
  return {
    studio,
    deps,
    status,
    capture,
    recorder,
    slot,
    file,
    requestFrame: (id: number, sequence: number) =>
      options!.requestFrame(id, sequence),
    loseCapture: () => loseCapture(),
    /** Delays the next guard reply until the returned function runs. */
    holdGuard() {
      const { promise, resolve } = Promise.withResolvers<void>()
      hold = promise
      return resolve
    },
    async record() {
      studio.select(100, 1)
      await studio.begin(true, DEFAULT_VIDEO_SETTINGS)
      const id = (await studio.preview(false))!
      await studio.arm(id)
      return id
    },
  }
}

let t: ReturnType<typeof setup>
beforeEach(() => {
  t = setup()
})

describe('approval', () => {
  test('an armed window session delivers frames', async () => {
    const id = await t.record()
    await expect(t.requestFrame(id, 1)).resolves.toBe(t.slot)
    expect(t.capture.output).toHaveBeenCalledWith(id, 1, 720)
  })

  test('a preview alone delivers nothing', async () => {
    t.studio.select(100, 1)
    await t.studio.begin(true, DEFAULT_VIDEO_SETTINGS)
    const id = (await t.studio.preview(false))!
    await expect(t.requestFrame(id, 1)).resolves.toBeNull()
    expect(t.capture.output).not.toHaveBeenCalled()
  })

  test('arming requires a recording', async () => {
    t.studio.select(100, 1)
    const id = (await t.studio.preview(false))!
    await expect(t.studio.arm(id)).resolves.toBe(false)
  })

  test('covering while an approval is in flight rejects it', async () => {
    t.studio.select(100, 1)
    await t.studio.begin(true, DEFAULT_VIDEO_SETTINGS)
    const id = (await t.studio.preview(false))!
    const releaseGuard = t.holdGuard()
    const armed = t.studio.arm(id)
    await t.studio.cover()
    releaseGuard()
    await expect(armed).resolves.toBe(false)
    expect(t.recorder.arm).not.toHaveBeenCalled()
  })

  test('covering while a frame awaits the guard drops the frame', async () => {
    const id = await t.record()
    const releaseGuard = t.holdGuard()
    const frame = t.requestFrame(id, 1)
    await t.studio.cover()
    releaseGuard()
    await expect(frame).resolves.toBeNull()
    expect(t.capture.output).not.toHaveBeenCalled()
  })

  test.each([
    ['covered', () => t.studio.revoke()],
    ['guard offline', () => (t.status.online = false)],
  ])('a frame rendered while %s is released unused', async (_name, act) => {
    const id = await t.record()
    const { promise, resolve } = Promise.withResolvers<OutputSlot>()
    t.capture.output.mockReturnValue(promise)
    const frame = t.requestFrame(id, 1)
    await vi.waitFor(() => expect(t.capture.output).toHaveBeenCalled())
    act()
    resolve(t.slot)
    await expect(frame).resolves.toBeNull()
    expect(t.slot.release).toHaveBeenCalledOnce()
  })

  test('a previous session cannot deliver after a new preview', async () => {
    const old = await t.record()
    const next = (await t.studio.preview(false))!
    await t.studio.arm(next)
    await expect(t.requestFrame(old, 5)).resolves.toBeNull()
    await expect(t.requestFrame(next, 1)).resolves.toBe(t.slot)
  })

  test('heartbeats only reach the recorder for the armed session', async () => {
    const id = await t.record()
    t.studio.pulse(id + 1)
    expect(t.recorder.pulse).not.toHaveBeenCalled()
    t.studio.pulse(id)
    expect(t.recorder.pulse).toHaveBeenCalledWith(id)
    t.studio.revoke()
    t.studio.pulse(id)
    expect(t.recorder.pulse).toHaveBeenCalledOnce()
  })
})

describe('faults', () => {
  test('a guard fault covers the recorder and tells the dashboard', async () => {
    const id = await t.record()
    t.studio.fault('timeout', id)
    expect(t.recorder.cover).toHaveBeenCalled()
    expect(t.capture.stop).not.toHaveBeenCalled()
    expect(t.deps.notifyCover).toHaveBeenCalledWith('timeout', id)
  })

  test('losing the guard also disconnects the source', async () => {
    await t.record()
    t.studio.fault('offline', 0)
    expect(t.capture.stop).toHaveBeenCalled()
  })

  test('losing the window covers, disconnects and notifies', async () => {
    const id = await t.record()
    t.loseCapture()
    expect(t.recorder.cover).toHaveBeenCalled()
    expect(t.deps.notifyCaptureLost).toHaveBeenCalledWith(1)
    await expect(t.requestFrame(id, 1)).resolves.toBeNull()
  })
})

describe('recording lifecycle', () => {
  test('the source and masks are frozen while recording', async () => {
    await t.record()
    expect(t.studio.select(200, 2)).toBe(false)
    expect(t.studio.updateMasks(1, 1, [])).toBe(false)
  })

  test('nothing can be selected without the guard', () => {
    t.status.online = false
    expect(t.studio.select(100, 1)).toBe(false)
    expect(t.deps.startCapture).not.toHaveBeenCalled()
  })

  test('losing the window during the save dialog starts nothing', async () => {
    t.studio.select(100, 1)
    t.deps.chooseDestination.mockImplementation(() => {
      t.loseCapture()
      return Promise.resolve('clip.mp4')
    })
    await expect(t.studio.begin(true, DEFAULT_VIDEO_SETTINGS)).rejects.toThrow()
    expect(t.deps.startRecorder).not.toHaveBeenCalled()
  })

  test('cancelling the dialog leaves the studio idle', async () => {
    t.deps.chooseDestination.mockResolvedValue(null)
    await expect(
      t.studio.begin(false, DEFAULT_VIDEO_SETTINGS),
    ).resolves.toBeNull()
    expect(t.studio.recording).toBe(false)
  })

  test('a recorder that fails to start is stopped and forgotten', async () => {
    t.recorder.ready = Promise.resolve(false)
    t.studio.select(100, 1)
    await expect(t.studio.begin(true, DEFAULT_VIDEO_SETTINGS)).rejects.toThrow()
    expect(t.recorder.stop).toHaveBeenCalled()
    expect(t.studio.recording).toBe(false)
  })

  test('finishing covers first and reports an incomplete file', async () => {
    await t.record()
    t.recorder.stop.mockResolvedValue(false)
    await expect(t.studio.finish()).resolves.toBe(false)
    expect(t.recorder.cover).toHaveBeenCalled()
    expect(t.studio.recording).toBe(false)
  })

  test('the demo path is closed to windows', async () => {
    const id = await t.record()
    await expect(t.studio.approveDemoFrame(id, 1)).resolves.toBe(false)
  })

  test('the demo records approved snapshots to a file', async () => {
    await t.studio.begin(false, DEFAULT_VIDEO_SETTINGS)
    const id = (await t.studio.preview(true))!
    await t.studio.arm(id)
    await expect(t.studio.approveDemoFrame(id, 1)).resolves.toBe(true)
    await t.studio.finish()
    expect(t.file.close).toHaveBeenCalled()
    expect(() => t.studio.write(new ArrayBuffer(1))).toThrow('Not recording')
  })
})

describe('outputs', () => {
  test('live output skips the file and the encoder, not the approval', async () => {
    t.studio.select(100, 1)
    await t.studio.begin(true, DEFAULT_VIDEO_SETTINGS, 'live')
    expect(t.deps.chooseDestination).not.toHaveBeenCalled()
    expect(t.deps.startRecorder).toHaveBeenCalledWith(
      expect.objectContaining({ codec: 'live', destination: null }),
    )
    const id = (await t.studio.preview(false))!
    await expect(t.requestFrame(id, 1)).resolves.toBeNull()
    await t.studio.arm(id)
    await expect(t.requestFrame(id, 1)).resolves.toBe(t.slot)
    await t.studio.finish()
    expect(t.studio.lastFile).toBeNull()
  })

  test('the demo cannot go live', async () => {
    await expect(
      t.studio.begin(false, DEFAULT_VIDEO_SETTINGS, 'live'),
    ).rejects.toThrow()
  })

  test('sound is off unless requested, and tied to the window', async () => {
    await t.record()
    expect(t.deps.startRecorder.mock.lastCall![0].audioWindow).toBeUndefined()
    await t.studio.finish()
    await t.studio.begin(true, { ...DEFAULT_VIDEO_SETTINGS, audio: true })
    expect(t.deps.startRecorder.mock.lastCall![0].audioWindow).toBe(100)
  })

  test('only a finished file is offered to the dashboard', async () => {
    await t.record()
    expect(t.studio.lastFile).toBeNull()
    await t.studio.finish()
    expect(t.studio.lastFile).toBe('clip.mp4')
    t.studio.forgetLastFile()
    expect(t.studio.lastFile).toBeNull()
  })
})
