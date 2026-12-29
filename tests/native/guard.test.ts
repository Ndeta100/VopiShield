import { setTimeout as wait } from 'node:timers/promises'
import { expect, onTestFinished, test } from 'vitest'
import { launchGuard } from '../../src/main/guard/guard-client'
import { built, windows } from './binaries'

test.runIf(windows)(
  'the guard enforces cover, approval and timeout on its own',
  async () => {
    const events: string[] = []
    const guard = launchGuard(built('VopiShieldGuard.exe'), (reason) =>
      events.push(reason),
    )
    onTestFinished(() => guard.close())
    async function send(command: string, type: string) {
      const reply = await guard.request(command)
      expect(reply?.type, command).toBe(type)
      return reply!.value
    }
    await send('F 0 1', 'DENIED')
    const first = await send('P 0', 'PREVIEW')
    await send('C', 'OK')
    await send(`A ${first}`, 'DENIED')
    const second = await send('P 0', 'PREVIEW')
    expect(second).not.toBe(first)
    await send(`A ${second}`, 'ARMED')
    await send(`F ${second} 1`, 'FRAME')
    await send(`F ${second} 1`, 'DENIED')
    await send(`F ${second} 2`, 'DENIED')
    const third = await send('P 0', 'PREVIEW')
    await send(`A ${third}`, 'ARMED')
    await send(`F ${third} 1`, 'FRAME')
    await wait(400)
    expect(events).toContain('timeout')
    await send(`F ${third} 2`, 'DENIED')
    await send('P 18446744073709551616', 'DENIED')
    await send('P 123456789', 'DENIED')
    await send('P -1', 'DENIED')
    await send('P 0 extra', 'DENIED')
    await send('P 0', 'PREVIEW')
    guard.close()
    await expect(guard.request('P 0')).resolves.toBeNull()
    expect(events.at(-1)).toBe('offline')
  },
)

test('a missing guard binary reports offline instead of throwing', async () => {
  const offline = Promise.withResolvers<string>()
  const guard = launchGuard(built('missing.exe'), offline.resolve)
  await expect(guard.request('C')).resolves.toBeNull()
  await expect(offline.promise).resolves.toBe('offline')
  expect(guard.status.online).toBe(false)
})
