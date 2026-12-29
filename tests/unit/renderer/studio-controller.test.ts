import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { StudioController } from '../../../src/renderer/studio/studio-controller'
import type { CoverReason, RecordingInfo } from '../../../src/shared/ipc'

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
  const info: RecordingInfo = { encoder: 'Test', format: 'MP4' }
  const api = {
    windows: vi.fn(() => Promise.resolve(['Notes'])),
    select: vi.fn(() => Promise.resolve(true)),
    disconnect: vi.fn(() => Promise.resolve()),
    setMasks: vi.fn(() => Promise.resolve(true)),
    status: vi.fn(() => Promise.resolve({ online: true, shortcut: true })),
    cover: vi.fn(() => Promise.resolve()),
    preview: vi.fn((): Promise<number | null> => Promise.resolve(++session)),
    arm: vi.fn(() => Promise.resolve(true)),
    pulse: vi.fn(() => Promise.resolve()),
    frame: vi.fn(() => Promise.resolve(true)),
    begin: vi.fn((): Promise<RecordingInfo | null> => Promise.resolve(info)),
    write: vi.fn(() => Promise.resolve()),
    finish: vi.fn(() => Promise.resolve(true)),
    reveal: vi.fn(() => Promise.resolve(true)),
    discard: vi.fn(() => Promise.resolve(true)),
    update: vi.fn(() => Promise.resolve({ status: 'current' as const })),
    onLoss: (listener: () => void) => {
      lose = listener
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
  t.controller.toggleDrawing()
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
      return Promise.resolve({ encoder: 'Test', format: 'MP4' })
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

  test('losing the window drops the source and its masks', async () => {
    await t.controller.loadWindow(0, 'Notes')
    await mask()
    expect(t.state().masks).toHaveLength(1)
    t.lose()
    expect(t.state()).toMatchObject({ mode: 'idle', masks: [], sourceName: '' })
  })

  test('a resized source is treated as lost', async () => {
    await t.controller.loadWindow(0, 'Notes')
    t.surface.width = 900
    vi.advanceTimersByTime(50)
    expect(t.state().mode).toBe('idle')
  })

  test('losing the guard disables recording', async () => {
    await t.record()
    t.cover('offline', 0)
    expect(t.state()).toMatchObject({ online: false, mode: 'covered' })
  })

  test('a recorder crash ends the recording', async () => {
    await t.record()
    t.api.finish.mockResolvedValueOnce(false)
    t.cover('recorder')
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
    expect(t.state().notice).toContain('GPU mask update failed')
  })

  test('masks cannot change while recording', async () => {
    await t.record()
    await mask()
    await t.controller.removeMask(0)
    expect(t.api.setMasks).not.toHaveBeenCalled()
  })
})

describe('live output', () => {
  const live = { encoder: 'Test', format: 'Live window' } as const

  test('needs the same approval and leaves no file behind', async () => {
    await t.controller.loadWindow(0, 'Notes')
    t.api.begin.mockResolvedValueOnce(live)
    await t.controller.startRecording('live')
    expect(t.api.begin).toHaveBeenCalledWith(true, expect.anything(), 'live')
    expect(t.api.arm).toHaveBeenCalledOnce()
    t.controller.hide()
    expect(t.state().mode).toBe('covered')
    await t.controller.stopRecording()
    expect(t.state()).toMatchObject({ phase: 'idle', saved: false })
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

  test('masks are locked while recording', async () => {
    await t.controller.startRecording()
    t.api.setMasks.mockClear()
    expect(t.controller.startMask({ x: 30, y: 30 })).toBe(false)
    await t.controller.nudgeMask(0, 8, 0, false)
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
