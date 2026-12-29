import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { OutputSlot } from '../../../src/main/capture/window-capture'
import type { GuardReply } from '../../../src/main/guard/guard-client'
import {
  StudioSession,
  type StudioDependencies,
} from '../../../src/main/studio-session'
import { DEFAULT_VIDEO_SETTINGS } from '../../../src/shared/schemas'

type StartCapture = Parameters<StudioDependencies['startCapture']>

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
    size: { width: 1344, height: 1440 },
    stop: vi.fn(),
    hide: vi.fn(),
    paint: vi.fn(),
    revoke: vi.fn(),
    pausePreview: vi.fn(),
    update: vi.fn(() => true),
    output: vi.fn((): Promise<OutputSlot | null> => Promise.resolve(slot)),
  }
  const createRecorder = () => ({
    ready: Promise.resolve(true),
    cover: vi.fn(),
    arm: vi.fn(() => true),
    pulse: vi.fn(),
    pause: vi.fn(),
    stop: vi.fn(() => Promise.resolve(true)),
  })
  /** The file recorder, and every other output in order of starting. */
  const recorder = createRecorder()
  const others: ReturnType<typeof createRecorder>[] = []
  const file = { write: vi.fn(), close: vi.fn() }
  let options: RecorderOptions | undefined
  let loseCapture = () => {}
  let resizeCapture = () => {}
  const deps = {
    guard: { request, status },
    startCapture: vi.fn((...[, , , , onLoss, onResized]: StartCapture) => {
      loseCapture = onLoss
      resizeCapture = onResized
      return capture
    }),
    startRecorder: vi.fn((value: RecorderOptions) => {
      options = value
      if (value.destination || value.codec === 'live') return recorder
      const other = createRecorder()
      others.push(other)
      return other
    }),
    chooseDestination: vi.fn((native: boolean): Promise<string | null> =>
      Promise.resolve(native ? 'clip.mp4' : 'clip.webm'),
    ),
    selectEncoder: vi.fn(() => Promise.resolve('x264' as const)),
    openDemoFile: vi.fn(() => file),
    notifyCover: vi.fn(),
    notifyCaptureLost: vi.fn(),
    notifyEnded: vi.fn(),
    prepareCamera: vi.fn(() => Promise.resolve(true)),
  } satisfies StudioDependencies
  const studio = new StudioSession(deps)
  return {
    studio,
    deps,
    status,
    capture,
    recorder,
    others,
    slot,
    file,
    requestFrame: (id: number, sequence: number) =>
      options!.requestFrame(id, sequence),
    loseCapture: () => loseCapture(),
    resizeCapture: () => resizeCapture(),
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
    await expect(t.requestFrame(id, 1)).resolves.toMatchObject({
      name: t.slot.name,
    })
    expect(t.capture.output).toHaveBeenCalledWith(
      id,
      1,
      expect.objectContaining({ width: 1344, height: 1440 }),
    )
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
    await expect(t.requestFrame(next, 1)).resolves.toMatchObject({
      name: t.slot.name,
    })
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
  test('masks can change while recording, but not the window', async () => {
    const id = await t.record()
    expect(t.studio.select(200, 2)).toBe(false)
    expect(t.studio.updateMasks(1, 1, [])).toBe(true)
    await expect(t.requestFrame(id, 1)).resolves.not.toBeNull()
  })

  test('the camera can change windows, and starts covered', async () => {
    t.studio.select(100, 1)
    await t.studio.begin(true, DEFAULT_VIDEO_SETTINGS, 'camera')
    const old = (await t.studio.preview(false))!
    await t.studio.arm(old)
    expect(t.studio.select(200, 2)).toBe(true)
    expect(t.others[0]!.cover).toHaveBeenCalled()
    const next = (await t.studio.preview(false))!
    await expect(t.requestFrame(next, 1)).resolves.toBeNull()
    await t.studio.arm(next)
    await expect(t.requestFrame(next, 2)).resolves.not.toBeNull()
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
    await expect(t.studio.finish('file')).resolves.toBe(false)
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
    await t.studio.finish('file')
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
    await expect(t.requestFrame(id, 1)).resolves.toMatchObject({
      name: t.slot.name,
    })
    await t.studio.finish('live')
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
    await t.studio.finish('file')
    await t.studio.begin(true, { ...DEFAULT_VIDEO_SETTINGS, audio: true })
    expect(t.deps.startRecorder.mock.lastCall![0].audioWindow).toBe(100)
  })

  test('only a finished file is offered to the dashboard', async () => {
    await t.record()
    expect(t.studio.lastFile).toBeNull()
    await t.studio.finish('file')
    expect(t.studio.lastFile).toBe('clip.mp4')
    t.studio.forgetLastFile()
    expect(t.studio.lastFile).toBeNull()
  })
})

describe('several outputs', () => {
  const start = (target: 'camera' | 'sound', speaker: string | null = null) =>
    t.studio.begin(true, DEFAULT_VIDEO_SETTINGS, target, speaker)

  test('a new output joins the current approval', async () => {
    const id = await t.record()
    await start('camera')
    expect(t.others[0]!.arm).toHaveBeenCalledWith(id)
  })

  test('an output started while covered stays covered', async () => {
    await t.record()
    t.studio.revoke()
    await start('camera')
    expect(t.others[0]!.arm).not.toHaveBeenCalled()
  })

  test('a cover during startup keeps the new output covered', async () => {
    await t.record()
    t.deps.prepareCamera.mockImplementationOnce(() => {
      t.studio.revoke()
      return Promise.resolve(true)
    })
    await start('camera')
    expect(t.others[0]!.arm).not.toHaveBeenCalled()
  })

  test('one timeout covers every output', async () => {
    const id = await t.record()
    await start('camera')
    await start('sound', 'device')
    t.deps.startRecorder.mock.lastCall![0].onFault('timeout', id)
    for (const output of [t.recorder, ...t.others])
      expect(output.cover).toHaveBeenCalled()
    expect(t.deps.notifyCover).toHaveBeenCalledWith('timeout', id)
  })

  test('a late timeout cannot cover the next session', async () => {
    const old = await t.record()
    const recorder = t.deps.startRecorder.mock.lastCall![0]
    const next = (await t.studio.preview(false))!
    await t.studio.arm(next)
    recorder.onFault('timeout', old)
    expect(t.deps.notifyCover).not.toHaveBeenCalled()
    await expect(t.requestFrame(next, 1)).resolves.toMatchObject({
      name: t.slot.name,
    })
  })

  test('stopping one output leaves the others approved', async () => {
    const id = await t.record()
    await start('camera')
    t.recorder.cover.mockClear()
    await t.studio.finish('camera')
    expect(t.others[0]!.cover).toHaveBeenCalled()
    expect(t.recorder.cover).not.toHaveBeenCalled()
    await expect(t.requestFrame(id, 1)).resolves.not.toBeNull()
    await t.studio.finish('file')
    await expect(t.requestFrame(id, 2)).resolves.toBeNull()
    expect(t.studio.recording).toBe(false)
  })

  test('nothing stays approved when the last two stop together', async () => {
    const id = await t.record()
    await start('camera')
    await Promise.all([t.studio.finish('camera'), t.studio.finish('file')])
    await expect(t.requestFrame(id, 1)).resolves.toBeNull()
  })

  test('the same output cannot run twice', async () => {
    await t.record()
    await start('camera')
    await expect(start('camera')).rejects.toThrow('Already running')
  })

  test('declining the camera setup starts nothing', async () => {
    t.studio.select(100, 1)
    t.deps.prepareCamera.mockResolvedValueOnce(false)
    await expect(start('camera')).resolves.toBeNull()
    expect(t.deps.startRecorder).not.toHaveBeenCalled()
  })

  test('losing the window during camera setup starts nothing', async () => {
    t.studio.select(100, 1)
    t.deps.prepareCamera.mockImplementationOnce(() => {
      t.loseCapture()
      return Promise.resolve(true)
    })
    await expect(start('camera')).rejects.toThrow('Source changed')
    expect(t.deps.startRecorder).not.toHaveBeenCalled()
  })

  test('sound needs a device and follows the window', async () => {
    t.studio.select(100, 1)
    await expect(start('sound')).rejects.toThrow()
    await start('sound', 'device')
    expect(t.deps.startRecorder).toHaveBeenCalledWith(
      expect.objectContaining({ audioWindow: 100, speaker: 'device' }),
    )
  })

  test('the camera keeps a standard size next to a sharper file', async () => {
    await t.record()
    await start('camera')
    expect(t.deps.startRecorder).toHaveBeenLastCalledWith(
      expect.objectContaining({
        video: expect.objectContaining({ width: 1920, height: 1080 }) as object,
      }),
    )
  })
})

describe('a window that changes its size', () => {
  const area = { x: 0, y: 0, w: 100, h: 100 }

  test('goes on by itself without areas drawn by hand', async () => {
    const id = await t.record()
    t.resizeCapture()
    expect(await t.requestFrame(id, 1)).not.toBeNull()
    expect(t.deps.notifyCover).not.toHaveBeenCalled()
  })

  test('is covered at once when areas may be in the wrong place', async () => {
    const id = await t.record()
    t.studio.updateMasks(1, 1, [area])
    t.recorder.cover.mockClear()
    t.resizeCapture()
    expect(t.recorder.cover).toHaveBeenCalledOnce()
    expect(t.deps.notifyCover).toHaveBeenCalledWith('resized', id)
    expect(await t.requestFrame(id, 1)).toBeNull()
  })

  test('areas that were removed do not count', async () => {
    const id = await t.record()
    t.studio.updateMasks(1, 1, [area])
    t.studio.updateMasks(1, 2, [])
    t.resizeCapture()
    expect(await t.requestFrame(id, 1)).not.toBeNull()
  })
})

test('only the file is paused', async () => {
  expect(t.studio.pause(true)).toBe(false)
  await t.record()
  await t.studio.begin(true, DEFAULT_VIDEO_SETTINGS, 'camera')
  expect(t.studio.pause(true)).toBe(true)
  expect(t.recorder.pause).toHaveBeenCalledExactlyOnceWith(true)
  expect(t.others[0]!.pause).not.toHaveBeenCalled()
})
