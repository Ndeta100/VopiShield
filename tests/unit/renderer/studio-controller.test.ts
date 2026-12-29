import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { INITIAL_ASSISTANT } from '../../../src/shared/assistant'
import { StudioController } from '../../../src/renderer/studio/studio-controller'
import type { CoverReason, RecordingInfo } from '../../../src/shared/ipc'
import type { OutputTarget } from '../../../src/shared/schemas'

function fakeCanvas(width = 0, height = 0): HTMLCanvasElement {
  const context = new Proxy({}, { get: () => () => undefined, set: () => true })
  return {
    width,
    height,
    getContext: () => context,
  } as unknown as HTMLCanvasElement
}

function setup() {
  let session = 0
  let cover: (reason: CoverReason, session: number) => void = () => {}
  let lose = () => {}
  let end: (target: OutputTarget) => void = () => {}
  const info: RecordingInfo = {
    encoder: 'Test',
    format: 'MP4',
    video: { width: 800, height: 600, fps: 60, mbps: 8 },
  }
  const api = {
    windows: vi.fn(() => Promise.resolve([{ name: 'Notes', icon: null }])),
    select: vi.fn(() => Promise.resolve(true)),
    disconnect: vi.fn(() => Promise.resolve()),
    setMasks: vi.fn(() => Promise.resolve(true)),
    setHiding: vi.fn(() => Promise.resolve()),
    onHidden: () => () => {},
    setStyle: vi.fn(() => Promise.resolve()),
    assistant: () => Promise.resolve(INITIAL_ASSISTANT),
    act: () => Promise.resolve(),
    done: () => Promise.resolve(),
    onAssistant: () => () => {},
    onTool: () => () => {},
    onPage: () => () => {},
    onMinimized: () => () => {},
    onTrimmed: () => () => {},
    pause: vi.fn(() => Promise.resolve(true)),
    trim: vi.fn(() => Promise.resolve(true)),
    cancelTrim: vi.fn(() => Promise.resolve()),
    status: vi.fn(() => Promise.resolve({ online: true, shortcut: true })),
    cover: vi.fn(() => Promise.resolve()),
    preview: vi.fn((): Promise<number | null> => Promise.resolve(++session)),
    arm: vi.fn(() => Promise.resolve(true)),
    pulse: vi.fn(() => Promise.resolve()),
    frame: vi.fn(() => Promise.resolve(true)),
    begin: vi.fn((): Promise<RecordingInfo | null> => Promise.resolve(info)),
    write: vi.fn(() => Promise.resolve()),
    finish: vi.fn(() => Promise.resolve(true)),
    play: vi.fn(() => Promise.resolve(true)),
    reveal: vi.fn(() => Promise.resolve(true)),
    discard: vi.fn(() => Promise.resolve(true)),
    update: vi.fn(() => Promise.resolve({ status: 'current' as const })),
    onLoss: (listener: () => void) => {
      lose = listener
      return () => {}
    },
    speakers: vi.fn(() => Promise.resolve(['Cable'])),
    onEnded: (listener: typeof end) => {
      end = listener
      return () => {}
    },
    onCover: (listener: typeof cover) => {
      cover = listener
      return () => {}
    },
  }
  const surface = fakeCanvas(800, 600)
  const controller = new StudioController(api, {
    createCanvas: () => fakeCanvas(),
    nativeSurface: () => surface,
  })
  const unmount = controller.mount(fakeCanvas(1280, 720))
  return {
    api,
    controller,
    surface,
    unmount,
    state: () => controller.getSnapshot(),
    cover: (reason: CoverReason, id = session) => cover(reason, id),
    lose: () => lose(),
    end: (target: OutputTarget) => end(target),
    async record() {
      await controller.loadWindow(0, 'Notes')
      await controller.startRecording()
    },
  }
}

let t: ReturnType<typeof setup>
beforeEach(() => {
  vi.useFakeTimers()
  t = setup()
})
afterEach(() => {
  t.unmount()
  vi.useRealTimers()
})

const mask = async () => {
  t.controller.startMask({ x: 10, y: 10 })
  await t.controller.finishMask({ x: 50, y: 50 })
}

describe('recording a window', () => {
  test('approves, sends heartbeats and saves', async () => {
    await t.record()
    expect(t.state()).toMatchObject({ mode: 'preview', phase: 'recording' })
    vi.advanceTimersByTime(200)
    expect(t.api.pulse).toHaveBeenCalledTimes(4)
    await t.controller.stopRecording()
    expect(t.state()).toMatchObject({ phase: 'idle', info: null })
    expect(t.state().notice).toContain('saved')
  })

  test('the shield covers and stops heartbeats at once', async () => {
    await t.record()
    t.api.cover.mockClear()
    t.controller.hide()
    expect(t.api.cover).toHaveBeenCalledOnce()
    expect(t.state().mode).toBe('covered')
    vi.advanceTimersByTime(500)
    expect(t.api.pulse).not.toHaveBeenCalled()
  })

  test('review stays private until the user resumes', async () => {
    await t.record()
    t.controller.hide()
    t.api.arm.mockClear()
    await t.controller.review()
    expect(t.state().mode).toBe('review')
    expect(t.api.arm).not.toHaveBeenCalled()
    await t.controller.resume()
    expect(t.state().mode).toBe('preview')
    expect(t.api.arm).toHaveBeenCalledOnce()
  })

  test('a late approval cannot undo the shield', async () => {
    await t.record()
    t.controller.hide()
    await t.controller.review()
    const { promise, resolve } = Promise.withResolvers<boolean>()
    t.api.arm.mockReturnValueOnce(promise)
    const resumed = t.controller.resume()
    t.controller.hide()
    resolve(true)
    await resumed
    expect(t.state().mode).toBe('covered')
    vi.advanceTimersByTime(500)
    expect(t.api.pulse).not.toHaveBeenCalled()
  })

  test('covering during the save dialog cancels the recording', async () => {
    await t.controller.loadWindow(0, 'Notes')
    t.api.begin.mockImplementationOnce(() => {
      t.controller.hide()
      return Promise.resolve({
        encoder: 'Test',
        format: 'MP4',
        video: { width: 800, height: 600, fps: 60, mbps: 8 },
      })
    })
    await t.controller.startRecording()
    expect(t.api.arm).not.toHaveBeenCalled()
    expect(t.api.finish).toHaveBeenCalledOnce()
    expect(t.state().phase).toBe('idle')
  })

  test('cancelling the save dialog keeps the preview', async () => {
    await t.controller.loadWindow(0, 'Notes')
    t.api.begin.mockResolvedValueOnce(null)
    await t.controller.startRecording()
    expect(t.state()).toMatchObject({ mode: 'preview', phase: 'idle' })
  })
})

describe('interruptions', () => {
  test('events from a retired session are ignored', async () => {
    await t.record()
    t.controller.hide()
    await t.controller.review()
    await t.controller.resume()
    t.cover('timeout', 1)
    expect(t.state().mode).toBe('preview')
    t.cover('timeout')
    expect(t.state().mode).toBe('covered')
  })

  test('output continues by itself after a short stall', async () => {
    await t.record()
    t.cover('timeout')
    expect(t.state().mode).toBe('covered')
    await vi.advanceTimersByTimeAsync(400)
    expect(t.state()).toMatchObject({ mode: 'preview', phase: 'recording' })
    expect(t.api.arm).toHaveBeenCalledTimes(2)
  })

  test.each([
    ['button', () => t.controller.hide()],
    ['shortcut', () => t.cover('shortcut')],
  ])('the shield %s wins over that', async (_name, press) => {
    await t.record()
    t.cover('timeout')
    press()
    await vi.advanceTimersByTimeAsync(1000)
    expect(t.state().mode).toBe('covered')
    expect(t.api.arm).toHaveBeenCalledOnce()
  })

  test('a stall during the shield or a review changes nothing', async () => {
    await t.record()
    t.controller.hide()
    await t.controller.review()
    t.cover('timeout')
    await vi.advanceTimersByTimeAsync(1000)
    expect(t.state().mode).toBe('covered')
  })

  test('repeated stalls wait for the user', async () => {
    await t.record()
    for (let i = 0; i < 4; i++) {
      t.cover('timeout')
      await vi.advanceTimersByTimeAsync(400)
    }
    expect(t.state().mode).toBe('covered')
    expect(t.state().notice).toContain('keeps stalling')
  })

  test('losing the window drops the source and its masks', async () => {
    await t.controller.loadWindow(0, 'Notes')
    await mask()
    expect(t.state().masks).toHaveLength(1)
    t.lose()
    expect(t.state()).toMatchObject({ mode: 'idle', masks: [], sourceName: '' })
  })

  test('losing the window saves the recording', async () => {
    await t.record()
    t.lose()
    await vi.waitFor(() => expect(t.state().phase).toBe('idle'))
    expect(t.api.finish).toHaveBeenCalledWith('file')
    expect(t.state().saved).toBe(true)
    expect(t.state().notice).toContain('window was closed')
  })

  test('a failed mask edit stops the recording and says why', async () => {
    await t.record()
    t.api.setMasks.mockResolvedValueOnce(false)
    await mask()
    await vi.waitFor(() => expect(t.state().phase).toBe('idle'))
    expect(t.state()).toMatchObject({ mode: 'idle', masks: [] })
    expect(t.state().notice).toContain('could not be hidden')
  })

  test('the window cannot be swapped while recording', async () => {
    await t.record()
    t.api.select.mockClear()
    await t.controller.loadWindow(0, 'Other')
    expect(t.api.select).not.toHaveBeenCalled()
  })

  test('a resized window goes on, and an emptied one is lost', async () => {
    await t.record()
    t.surface.width = 900
    t.cover('resized')
    vi.advanceTimersByTime(50)
    expect(t.state()).toMatchObject({
      mode: 'preview',
      phase: 'recording',
      sourceSize: { width: 900, height: 600 },
    })
    t.surface.width = 0
    vi.advanceTimersByTime(50)
    expect(t.state().mode).toBe('idle')
  })

  test('areas drawn by hand are reviewed after a resize', async () => {
    await t.record()
    await mask()
    t.cover('resized')
    expect(t.state()).toMatchObject({ mode: 'covered', phase: 'recording' })
    expect(t.state().notice).toContain('hidden areas')
    await t.controller.review()
    await t.controller.resume()
    expect(t.state()).toMatchObject({ mode: 'preview', phase: 'recording' })
    expect(t.state().masks).toHaveLength(1)
  })

  test('the clock stands still while paused', async () => {
    await t.record()
    vi.advanceTimersByTime(2000)
    await t.controller.togglePause()
    expect(t.api.pause).toHaveBeenLastCalledWith(true)
    vi.advanceTimersByTime(5000)
    expect(t.state()).toMatchObject({ paused: true, seconds: 2 })
    await t.controller.togglePause()
    vi.advanceTimersByTime(1000)
    expect(t.state()).toMatchObject({ paused: false, seconds: 3 })
    await t.controller.togglePause()
    await t.controller.stopRecording()
    expect(t.state().paused).toBe(false)
  })

  test('only a finished recording can be trimmed', async () => {
    await t.record()
    expect(await t.controller.trimRecording(1, 2)).toBe(false)
    await t.controller.stopRecording()
    expect(await t.controller.trimRecording(1, 2)).toBe(true)
    expect(t.api.trim).toHaveBeenCalledExactlyOnceWith(1, 2)
    expect(t.state()).toMatchObject({ trimming: null, saved: true })
    t.api.trim.mockResolvedValueOnce(false)
    expect(await t.controller.trimRecording(1, 2)).toBe(false)
  })

  test('losing the guard disables recording', async () => {
    await t.record()
    t.cover('offline', 0)
    expect(t.state()).toMatchObject({ online: false, mode: 'covered' })
  })

  test('a recorder crash ends the recording', async () => {
    await t.record()
    t.api.finish.mockResolvedValueOnce(false)
    t.end('file')
    await vi.waitFor(() => expect(t.state().phase).toBe('idle'))
    expect(t.state().notice).toContain('incomplete')
  })
})

describe('masks', () => {
  test('a mask is listed only after the GPU confirms it', async () => {
    await t.controller.loadWindow(0, 'Notes')
    const { promise, resolve } = Promise.withResolvers<boolean>()
    t.api.setMasks.mockReturnValueOnce(promise)
    const applied = mask()
    expect(t.state()).toMatchObject({ applying: true, masks: [] })
    resolve(true)
    await applied
    expect(t.state().masks).toEqual([{ x: 10, y: 10, w: 40, h: 40 }])
  })

  test('a failed mask update disconnects the window', async () => {
    await t.controller.loadWindow(0, 'Notes')
    t.api.setMasks.mockResolvedValueOnce(false)
    await mask()
    expect(t.state().mode).toBe('idle')
    expect(t.state().notice).toContain('could not be hidden')
  })

  test('masks can change while recording, without an interruption', async () => {
    await t.record()
    t.api.cover.mockClear()
    await mask()
    expect(t.state().masks).toHaveLength(1)
    await t.controller.removeMask(0)
    expect(t.state()).toMatchObject({ masks: [], phase: 'recording' })
    expect(t.api.cover).not.toHaveBeenCalled()
  })

  test('masks can be added during a private review', async () => {
    await t.record()
    t.controller.hide()
    await mask()
    expect(t.state().masks).toHaveLength(0)
    await t.controller.review()
    t.api.arm.mockClear()
    await mask()
    expect(t.state()).toMatchObject({ mode: 'review', selected: 0 })
    expect(t.api.arm).not.toHaveBeenCalled()
  })

  test('the button adds an area that is ready to move', async () => {
    await t.controller.loadWindow(0, 'Notes')
    await t.controller.addMask()
    expect(t.state()).toMatchObject({ selected: 0 })
    expect(t.state().masks).toHaveLength(1)
  })
})

describe('sharing', () => {
  beforeEach(() => t.controller.loadWindow(0, 'Notes'))

  test('needs the same approval and leaves no file behind', async () => {
    await t.controller.startShare('live')
    expect(t.api.begin).toHaveBeenCalledWith(
      true,
      expect.anything(),
      'live',
      null,
    )
    expect(t.api.arm).toHaveBeenCalledOnce()
    expect(t.state().shares.live).toBe('on')
    await t.controller.stopShare('live')
    expect(t.api.finish).toHaveBeenCalledWith('live')
    expect(t.state()).toMatchObject({ saved: false, shares: { live: 'off' } })
  })

  test('review stays private while only sharing', async () => {
    await t.controller.startShare('camera')
    t.controller.hide()
    t.api.arm.mockClear()
    await t.controller.review()
    expect(t.state().mode).toBe('review')
    expect(t.api.arm).not.toHaveBeenCalled()
    await t.controller.resume()
    expect(t.api.arm).toHaveBeenCalledOnce()
  })

  test('stopping one output does not cover the others', async () => {
    await t.controller.startShare('live')
    await t.controller.startRecording()
    expect(t.api.arm).toHaveBeenCalledOnce()
    t.api.cover.mockClear()
    await t.controller.stopRecording()
    expect(t.api.cover).not.toHaveBeenCalled()
    expect(t.state()).toMatchObject({ saved: true, shares: { live: 'on' } })
    await t.controller.stopShare('live')
    expect(t.api.cover).toHaveBeenCalledOnce()
  })

  test('a failed recording leaves the live window approved', async () => {
    await t.controller.startShare('live')
    t.api.cover.mockClear()
    t.api.begin.mockRejectedValueOnce(new Error())
    await t.controller.startRecording()
    expect(t.api.cover).not.toHaveBeenCalled()
    expect(t.state()).toMatchObject({ phase: 'idle', shares: { live: 'on' } })
  })

  test('covering during the camera setup cancels it', async () => {
    t.api.begin.mockImplementationOnce(() => {
      t.controller.hide()
      return Promise.resolve({
        encoder: 'Test',
        format: 'Shared',
        video: { width: 800, height: 600, fps: 60, mbps: 8 },
      })
    })
    await t.controller.startShare('camera')
    expect(t.api.arm).not.toHaveBeenCalled()
    expect(t.api.finish).toHaveBeenCalledWith('camera')
    expect(t.state().shares.camera).toBe('off')
  })

  test('declining the camera setup is not an error', async () => {
    t.api.begin.mockResolvedValueOnce(null)
    await t.controller.startShare('camera')
    expect(t.api.finish).not.toHaveBeenCalled()
    expect(t.state()).toMatchObject({ notice: '', shares: { camera: 'off' } })
  })

  test('closing the live window ends only that output', async () => {
    await t.controller.startShare('live')
    await t.controller.startShare('camera')
    t.end('live')
    await vi.waitFor(() => expect(t.state().shares.live).toBe('off'))
    expect(t.state()).toMatchObject({
      mode: 'preview',
      shares: { camera: 'on' },
    })
  })

  test('settings are locked', async () => {
    await t.controller.startShare('camera')
    t.controller.updateSettings({ resolution: '1080' })
    expect(t.state().settings.resolution).toBe('original')
  })

  test('a new window stays covered until it is approved', async () => {
    await t.controller.startShare('camera')
    t.lose()
    expect(t.state()).toMatchObject({ mode: 'idle', shares: { camera: 'on' } })
    t.api.arm.mockClear()
    await t.controller.loadWindow(0, 'Other')
    expect(t.state().mode).toBe('review')
    expect(t.api.arm).not.toHaveBeenCalled()
    await t.controller.resume()
    expect(t.api.arm).toHaveBeenCalledOnce()
  })

  test('sound waits for a device and keeps it by name', async () => {
    await t.controller.loadSpeakers()
    await t.controller.startShare('sound')
    expect(t.api.begin).not.toHaveBeenCalled()
    t.controller.chooseSpeaker(0)
    t.api.speakers.mockResolvedValueOnce(['New', 'Cable'])
    await t.controller.loadSpeakers()
    expect(t.state().speaker).toBe(1)
    await t.controller.startShare('sound')
    expect(t.api.begin).toHaveBeenCalledWith(
      true,
      expect.anything(),
      'sound',
      1,
    )
  })
})

describe('editing a mask', () => {
  beforeEach(async () => {
    await t.controller.loadWindow(0, 'Notes')
    await mask()
  })

  test('dragging it moves it through the GPU', async () => {
    expect(t.controller.startMask({ x: 30, y: 30 })).toBe(true)
    expect(t.state().selected).toBe(0)
    await t.controller.finishMask({ x: 130, y: 80 })
    const moved = { x: 110, y: 60, w: 40, h: 40 }
    expect(t.api.setMasks).toHaveBeenLastCalledWith([moved])
    expect(t.state().masks).toEqual([moved])
  })

  test('a click selects without another GPU update', async () => {
    t.api.setMasks.mockClear()
    t.controller.startMask({ x: 30, y: 30 })
    await t.controller.finishMask({ x: 30, y: 30 })
    expect(t.state().selected).toBe(0)
    expect(t.api.setMasks).not.toHaveBeenCalled()
  })
})

test('a finished recording can be deleted once', async () => {
  await t.record()
  await t.controller.stopRecording()
  expect(t.state().saved).toBe(true)
  await t.controller.discardRecording()
  expect(t.state()).toMatchObject({ saved: false })
})
