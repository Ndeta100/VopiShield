import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import type { Worker } from 'node:worker_threads'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { FromWorker, ToWorker } from '../../../src/main/capture/messages'
import {
  startWindowCapture,
  type WindowCapture,
} from '../../../src/main/capture/window-capture'

vi.mock('electron', () => ({ sharedTexture: {} }))
vi.mock('../../../src/main/logger', () => ({ logger: { warn: vi.fn() } }))

const size = { width: 1280, height: 720 }
const ticket = { session: 1, sequence: 1 }
const mask = { x: 0, y: 0, w: 100, h: 100 }

describe('mask edits while an output frame is on its way', () => {
  let worker: EventEmitter & { postMessage: (message: ToWorker) => void }
  let capture: WindowCapture
  const posted = vi.fn<(message: ToWorker) => void>()
  const reply = (message: FromWorker) => worker.emit('message', message)
  const output = (revision: number, slot: number) =>
    reply({
      type: 'output',
      ticket,
      width: 1280,
      height: 720,
      slot,
      revision,
      name: `revision-${revision}`,
    })

  beforeEach(() => {
    vi.useFakeTimers()
    posted.mockClear()
    worker = Object.assign(new EventEmitter(), { postMessage: posted })
    capture = startWindowCapture(
      worker as unknown as Worker,
      {} as WebContents,
      7,
      {
        onLoss: vi.fn(),
        onHidden: vi.fn(),
        onPage: vi.fn(),
        onResized: vi.fn(),
        onMinimized: vi.fn(),
      },
    )
    return () => {
      capture.stop()
      vi.useRealTimers()
    }
  })

  test('the frame is requested again with the new masks', () => {
    void capture.output(1, 1, size)
    expect(capture.update(7, 1, [mask])).toBe(true)
    expect(posted.mock.calls.map(([message]) => message)).toMatchObject([
      { type: 'output', revision: 0 },
      { type: 'masks' },
      { type: 'output', ticket, size, revision: 1 },
    ])
  })

  test('a frame with the old masks is never delivered', async () => {
    const frame = capture.output(1, 1, size)
    capture.update(7, 1, [mask])
    output(0, 4)
    expect(posted).toHaveBeenLastCalledWith({ type: 'release', slot: 4 })
    output(1, 5)
    expect((await frame)?.name).toBe('revision-1')
  })

  test('only a denial for the current masks counts', async () => {
    const settled = vi.fn()
    const frame = capture.output(1, 1, size).then(settled)
    capture.update(7, 1, [mask])
    reply({ type: 'denied', ticket, revision: 0 })
    await Promise.resolve()
    expect(settled).not.toHaveBeenCalled()
    reply({ type: 'denied', ticket, revision: 1 })
    await frame
    expect(settled).toHaveBeenCalledWith(null)
  })

  test('without the new frame, the request still times out', async () => {
    const frame = capture.output(1, 1, size)
    capture.update(7, 1, [mask])
    output(0, 4)
    vi.advanceTimersByTime(1000)
    await expect(frame).resolves.toBeNull()
  })
})
