import { expect, test, vi } from 'vitest'
import { Assistant } from '../../../src/main/assistant/assistant'
import { ChatError } from '../../../src/main/assistant/chatgpt'
import { AccountError } from '../../../src/main/assistant/chatgpt-account'

function setup() {
  const account = {
    signedIn: false,
    email: '',
    signIn: vi.fn(() => {
      account.signedIn = true
      return Promise.resolve(true)
    }),
    signOut: vi.fn(() => {
      account.signedIn = false
      return Promise.resolve(true)
    }),
    cancel: vi.fn(),
  }
  const chat = {
    send: vi.fn((_text: string, onText: (delta: string) => void) => {
      onText('Hel')
      onText('lo')
      return Promise.resolve()
    }),
    stop: vi.fn(),
    clear: vi.fn(),
  }
  const bridge = { start: vi.fn(() => Promise.resolve(true)), stop: vi.fn() }
  const deps = {
    account,
    chat,
    bridge,
    saveBridge: vi.fn(),
    openExtension: vi.fn(() => Promise.resolve(true)),
    openUrl: vi.fn(() => Promise.resolve()),
    onChange: vi.fn(),
    onProblem: vi.fn(),
  }
  return { ...deps, assistant: new Assistant(deps) }
}

test('is off until the user connects it', async () => {
  const { assistant, chat, bridge } = setup()
  expect(assistant.state).toMatchObject({ account: 'out', bridge: false })
  await assistant.act({ type: 'send', text: 'hello' })
  expect(chat.send).not.toHaveBeenCalled()
  expect(bridge.start).not.toHaveBeenCalled()
})

test('shows the answer as one message', async () => {
  const { assistant } = setup()
  await assistant.act({ type: 'sign-in' })
  expect(assistant.state).toMatchObject({ account: 'in', welcome: true })
  await assistant.act({ type: 'send', text: 'hi' })
  expect(assistant.state).toMatchObject({
    busy: false,
    messages: [
      { role: 'user', text: 'hi' },
      { role: 'assistant', text: 'Hello' },
    ],
  })
})

test('a refused sign-in explains itself, giving up does not', async () => {
  const { assistant, account } = setup()
  account.signIn.mockRejectedValueOnce(new AccountError('no-plan'))
  await assistant.act({ type: 'sign-in' })
  expect(assistant.state.account).toBe('out')
  expect(assistant.state.messages[0]?.text).toMatch(/did not allow/)
  account.signIn.mockRejectedValueOnce(new AccountError('declined'))
  await assistant.act({ type: 'sign-in' })
  expect(assistant.state.messages).toEqual([])
})

test('an ended sign-in leads back to the sign-in button', async () => {
  const { assistant, account, chat } = setup()
  await assistant.act({ type: 'sign-in' })
  chat.send.mockImplementationOnce(() => {
    account.signedIn = false
    return Promise.reject(new ChatError('signed-out'))
  })
  await assistant.act({ type: 'send', text: 'hi' })
  expect(assistant.state).toMatchObject({ account: 'out', busy: false })
  expect(assistant.state.messages.at(-1)?.role).toBe('error')
})

test('a usage limit gets its own message', async () => {
  const { assistant, chat, openUrl } = setup()
  await assistant.act({ type: 'sign-in' })
  chat.send.mockRejectedValueOnce(new ChatError('limit'))
  await assistant.act({ type: 'send', text: 'hi' })
  expect(assistant.state.messages.at(-1)?.role).toBe('limit')
  await assistant.act({ type: 'usage' })
  expect(openUrl).toHaveBeenCalledWith('https://chatgpt.com/settings/usage')
})

test('Claude can connect only after the user turns it on', async () => {
  const { assistant, bridge, saveBridge, openExtension } = setup()
  await assistant.act({ type: 'connect-claude' })
  expect(assistant.state.bridge).toBe(true)
  expect(openExtension).toHaveBeenCalledOnce()
  await assistant.act({ type: 'bridge', on: false })
  expect(bridge.stop).toHaveBeenCalledOnce()
  expect(saveBridge.mock.calls).toEqual([[true], [false]])
  bridge.start.mockResolvedValueOnce(false)
  await assistant.act({ type: 'bridge', on: true })
  expect(assistant.state.bridge).toBe(false)
  expect(assistant.state.messages.at(-1)?.role).toBe('error')
})
