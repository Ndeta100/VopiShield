import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import launch from '../desktop/guard.cjs'

test(
  'Windows guard enforces independent cover, approval and timeout',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const events = []
    const guard = launch((reason) => events.push(reason))
    t.after(guard.close)
    async function send(command, type) {
      const reply = await guard.request(command)
      assert.equal(reply?.type, type, command)
      return reply.value
    }
    await send('F 0 1', 'DENIED')
    const first = await send('P 0', 'PREVIEW')
    await send('C', 'OK')
    await send('A ' + first, 'DENIED')
    const second = await send('P 0', 'PREVIEW')
    assert.notEqual(first, second)
    await send('A ' + second, 'ARMED')
    await send('F ' + second + ' 1', 'FRAME')
    await send('F ' + second + ' 1', 'DENIED')
    await send('F ' + second + ' 2', 'DENIED')
    const third = await send('P 0', 'PREVIEW')
    await send('A ' + third, 'ARMED')
    await send('F ' + third + ' 1', 'FRAME')
    await wait(400)
    assert.ok(events.includes('timeout'))
    await send('F ' + third + ' 2', 'DENIED')
    await send('P 18446744073709551616', 'DENIED')
    await send('P 123456789', 'DENIED')
    await send('P -1', 'DENIED')
    await send('P 0 extra', 'DENIED')
    await send('P 0', 'PREVIEW')
    guard.close()
    assert.equal(await guard.request('P 0'), null)
    assert.equal(events.at(-1), 'offline')
  },
)
