import { expect, test, vi } from 'vitest'
import type { OutputSlot } from '../../../src/main/capture/window-capture'
import type { Size } from '../../../src/shared/video-plan'
import { FrameBroker } from '../../../src/main/recording/frame-broker'

const hd = { width: 1280, height: 720 }

function setup() {
  const pending: ((slot: OutputSlot | null) => void)[] = []
  const produce = vi.fn<
    (session: number, size: Size) => Promise<OutputSlot | null>
  >(() => new Promise((resolve) => pending.push(resolve)))
  const slot = () => ({ name: 'texture', release: vi.fn<() => void>() })
  return { broker: new FrameBroker(produce), produce, pending, slot }
}
const settled = () => new Promise((resolve) => setImmediate(resolve))

test('requests made during a render share the next frame', async () => {
  const { broker, produce, pending, slot } = setup()
  const first = broker.request(1, hd)
  const second = broker.request(1, hd)
  const third = broker.request(1, hd)
  expect(produce).toHaveBeenCalledOnce()
  pending[0]!(slot())
  await first
  await settled()
  expect(produce).toHaveBeenCalledTimes(2)

  const shared = slot()
  pending[1]!(shared)
  const [a, b] = await Promise.all([second, third])
  a!.release()
  a!.release()
  expect(shared.release).not.toHaveBeenCalled()
  b!.release()
  expect(shared.release).toHaveBeenCalledOnce()
})

test('sessions never share a frame', async () => {
  const { broker, produce, pending, slot } = setup()
  const first = broker.request(1, hd)
  const old = broker.request(1, hd)
  const next = broker.request(2, hd)
  pending[0]!(slot())
  await first
  await settled()
  expect(produce).toHaveBeenLastCalledWith(1, hd)
  pending[1]!(null)
  await expect(old).resolves.toBeNull()
  await settled()
  expect(produce).toHaveBeenLastCalledWith(2, hd)
  pending[2]!(slot())
  await expect(next).resolves.not.toBeNull()
})

test('a failed render denies the frame and keeps serving', async () => {
  const { broker, produce } = setup()
  produce.mockRejectedValueOnce(new Error('gone'))
  await expect(broker.request(1, hd)).resolves.toBeNull()
  void broker.request(1, hd)
  expect(produce).toHaveBeenCalledTimes(2)
})

test('outputs of different sizes get their own frame', async () => {
  const { broker, produce, pending, slot } = setup()
  const tall = { width: 1344, height: 1440 }
  const first = broker.request(1, hd)
  const second = broker.request(1, tall)
  pending[0]!(slot())
  await first
  await settled()
  expect(produce).toHaveBeenLastCalledWith(1, tall)
  pending[1]!(slot())
  await expect(second).resolves.not.toBeNull()
})
