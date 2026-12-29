import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Bridge } from '../../../src/main/assistant/bridge'
import type { ToolCall } from '../../../src/shared/assistant'

const name = `vopishield-unit-${process.pid}`
const path =
  process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : join(tmpdir(), name)
const runTool = vi.fn<(call: ToolCall) => Promise<string>>(() =>
  Promise.resolve('Done.'),
)
let bridge: Bridge
beforeEach(async () => {
  runTool.mockClear()
  bridge = new Bridge(path, runTool)
  expect(await bridge.start()).toBe(true)
})
afterEach(() => bridge.stop())

/** Sends text and resolves with everything received until the end. */
const exchange = (text: string) =>
  new Promise<string>((resolve) => {
    let received = ''
    const socket = connect(path, () => socket.write(text))
    socket.setEncoding('utf8')
    socket.on('data', (data) => {
      received += String(data)
      socket.end()
    })
    socket.on('error', () => {})
    socket.on('close', () => resolve(received))
  })

test('runs an allowed call', async () => {
  const line = JSON.stringify({ id: 3, name: 'shield', input: {} }) + '\n'
  expect(JSON.parse(await exchange(line))).toEqual({ id: 3, text: 'Done.' })
  expect(runTool).toHaveBeenCalledExactlyOnceWith({ name: 'shield', input: {} })
})

test('refuses to switch protection off', async () => {
  const input = { emails: false }
  const line = JSON.stringify({ id: 1, name: 'protect', input }) + '\n'
  expect(await exchange(line)).toContain('Not done')
  expect(runTool).not.toHaveBeenCalled()
})

test.each(['nonsense\n', '{"id":"x"}\n', 'x'.repeat(70_000)])(
  'hangs up on garbage',
  async (text) => {
    expect(await exchange(text)).toBe('')
  },
)

test('nothing answers once it is off', async () => {
  bridge.stop()
  expect(await exchange('{"id":1,"name":"shield","input":{}}\n')).toBe('')
})
