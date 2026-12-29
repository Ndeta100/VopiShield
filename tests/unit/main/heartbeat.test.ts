import { expect, test, vi } from 'vitest'
import { Heartbeat } from '../../../src/main/heartbeat'

test('reports a hang once after five missed answers', () => {
  vi.useFakeTimers()
  const ping = vi.fn()
  const onHang = vi.fn()
  const heartbeat = new Heartbeat(ping, onHang)
  for (let i = 0; i < 20; i++) {
    vi.advanceTimersByTime(1000)
    heartbeat.alive()
  }
  expect(ping).toHaveBeenCalledTimes(20)
  vi.advanceTimersByTime(5000)
  expect(onHang).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1000)
  expect(onHang).toHaveBeenCalledOnce()
  heartbeat.stop()
  vi.advanceTimersByTime(60_000)
  expect(onHang).toHaveBeenCalledOnce()
  vi.useRealTimers()
})
