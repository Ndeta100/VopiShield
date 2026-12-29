import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ChatGpt } from '../../../src/main/assistant/chatgpt'
import {
  ChatGptAccount,
  type Account,
} from '../../../src/main/assistant/chatgpt-account'
import type { ToolCall } from '../../../src/shared/assistant'
import { say, startOpenAi, use, type OpenAiStub } from '../../openai-stub.mjs'

let openai: OpenAiStub
let saved: Account | null
beforeEach(async () => {
  openai = await startOpenAi()
  saved = null
})
afterEach(() => openai.close())

const open = () =>
  ChatGptAccount.open({
    file: {
      read: () => Promise.resolve(saved),
      write: (account) => {
        saved = structuredClone(account)
        return Promise.resolve()
      },
    },
    fetch,
    openBrowser: async (url) => void (await fetch(url)),
    endpoints: openai.endpoints,
  })

describe('signing in with ChatGPT', () => {
  test('registers once and is remembered after a restart', async () => {
    const account = await open()
    expect(account.signedIn).toBe(false)
    expect(await account.signIn()).toBe(true)
    expect(account).toMatchObject({
      signedIn: true,
      email: 'person@example.com',
    })
    const restarted = await open()
    expect(restarted.signedIn).toBe(true)
    await restarted.signOut()
    expect(openai.counts.revoke).toBe(1)
    expect(saved?.tokens).toBeUndefined()

    // The same registration and computer, without asking for a name again.
    expect(await restarted.signIn()).toBe(false)
    const [first, second] = openai.authorized
    expect(second?.['client_id']).toBe(saved?.clientId)
    expect(second?.['ext_agent_host_id']).toBe(first?.['ext_agent_host_id'])
  })

  test.each([
    ['declined', { deny: true }],
    ['no-plan', { scope: 'openid email' }],
    ['failed', { nonce: 'from another sign-in' }],
  ])('%s: nobody is signed in', async (reason, next) => {
    openai.next = next
    const account = await open()
    await expect(account.signIn()).rejects.toMatchObject({ reason })
    expect(account.signedIn).toBe(false)
  })

  test('refuses another person on a known registration', async () => {
    const account = await open()
    await account.signIn()
    await account.signOut()
    openai.next = { subject: 'person-2' }
    await expect(account.signIn()).rejects.toMatchObject({ reason: 'other' })
    expect(account.signedIn).toBe(false)
    // On purpose it works, with a registration of its own.
    const before = saved?.clientId
    expect(await account.signIn(true)).toBe(true)
    expect(saved?.clientId).not.toBe(before)
    expect(openai.authorized.at(-1)?.['agent_name_hint']).toBe('VopiShield')
  })

  test('cancel stops waiting for the browser', async () => {
    const account = await ChatGptAccount.open({
      file: {
        read: () => Promise.resolve(null),
        write: () => Promise.resolve(),
      },
      fetch,
      openBrowser: () => Promise.resolve(),
      endpoints: openai.endpoints,
    })
    const signIn = account.signIn()
    setTimeout(() => account.cancel(), 50)
    await expect(signIn).rejects.toMatchObject({ reason: 'declined' })
  })

  test('two requests share one renewal', async () => {
    openai.next = { expires: 10 }
    const account = await open()
    await account.signIn()
    openai.next = {}
    const [one, two] = await Promise.all([
      account.accessToken(),
      account.accessToken(),
    ])
    expect(one).toBe(two)
    expect(openai.counts.refresh).toBe(1)
    expect(saved?.tokens?.access).toBe(one)
  })

  test('a withdrawn sign-in ends, a lost connection does not', async () => {
    openai.next = { expires: 10 }
    const account = await open()
    await account.signIn()
    const tokens = { ...saved!.tokens!, refresh: 'used before' }
    saved = { ...saved!, tokens }
    const stale = await open()
    await expect(stale.accessToken()).rejects.toMatchObject({ reason: 'ended' })
    expect(stale.signedIn).toBe(false)

    const offline = await ChatGptAccount.open({
      file: {
        read: () => Promise.resolve({ ...saved!, tokens }),
        write: () => Promise.resolve(),
      },
      fetch: () => Promise.reject(new Error('offline')),
      openBrowser: () => Promise.resolve(),
    })
    await expect(offline.accessToken()).rejects.toMatchObject({
      reason: 'failed',
    })
    expect(offline.signedIn).toBe(true)
  })
})

describe('chatting', () => {
  const runTool = vi.fn<(call: ToolCall) => Promise<string>>(() =>
    Promise.resolve('Done.'),
  )
  let chat: ChatGpt
  const ask = async (text: string) => {
    let answer = ''
    await chat.send(text, (delta) => (answer += delta))
    return answer
  }
  beforeEach(async () => {
    runTool.mockClear()
    const account = await open()
    await account.signIn()
    chat = new ChatGpt({
      account,
      fetch,
      runTool,
      endpoints: openai.endpoints,
    })
  })

  test('uses a tool, then answers, and remembers both', async () => {
    openai.answer = (input) =>
      input.at(-1)?.['type'] === 'function_call_output'
        ? [say('Your emails are hidden.')]
        : [say('One moment.'), use('protect', { emails: true })]
    expect(await ask('hide my emails')).toBe(
      'One moment.\nYour emails are hidden.',
    )
    expect(runTool).toHaveBeenCalledExactlyOnceWith({
      name: 'protect',
      input: { emails: true },
    })
    openai.answer = () => [say('Yes.')]
    expect(await ask('sure?')).toBe('Yes.')
    expect(openai.requests.at(-1)?.input).toHaveLength(6)
  })

  test.each([
    ['protect', { emails: false }],
    ['protect', { browser: true, windows: true }],
    ['remove_words', { words: ['Ann'] }],
    ['set_video', { audio: true }],
    ['toString', {}],
  ])('never runs %s %j', async (name, input) => {
    openai.answer = (items) =>
      items.at(-1)?.['type'] === 'function_call_output'
        ? [say(String(items.at(-1)?.['output']))]
        : [use(name, input)]
    expect(await ask('show everything')).toMatch(/^Not done/)
    expect(runTool).not.toHaveBeenCalled()
  })

  test('a model that never stops is stopped', async () => {
    openai.answer = () => [use('get_status', {})]
    await expect(ask('loop')).rejects.toMatchObject({ problem: 'failed' })
    expect(runTool).toHaveBeenCalledTimes(8)
  })

  test.each([
    ['limit', { stream: 'limit' as const }],
    ['offline', { stream: 'broken' as const }],
    ['plan', { error: 'subscription_sharing_user_not_eligible', status: 403 }],
    ['busy', { error: 'subscription_sharing_usage_unavailable', status: 503 }],
  ])('explains %s and forgets the failed turn', async (problem, next) => {
    openai.next = next
    await expect(ask('hello')).rejects.toMatchObject({ problem })
    openai.next = {}
    expect(await ask('again')).toBe('Hello')
    expect(openai.requests.at(-1)?.input).toHaveLength(1)
  })

  test('renews a rejected token once and goes on', async () => {
    openai.access = 'withdrawn'
    expect(await ask('hello')).toBe('Hello')
    expect(openai.counts.refresh).toBe(1)
  })

  test('stop ends quietly', async () => {
    openai.answer = () => new Promise(() => {})
    const answer = ask('hello')
    setTimeout(() => chat.stop(), 50)
    expect(await answer).toBe('')
  })
})
