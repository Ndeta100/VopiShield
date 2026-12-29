import {
  INITIAL_ASSISTANT,
  type AssistantAction,
  type AssistantState,
} from '../../shared/assistant'
import type { Bridge } from './bridge'
import { ChatError, type ChatGpt, type ChatProblem } from './chatgpt'
import { AccountError, type ChatGptAccount } from './chatgpt-account'

const USAGE_URL = 'https://chatgpt.com/settings/usage'

const CHAT_PROBLEMS: Record<ChatProblem, string> = {
  limit: 'Review your plan or the limit for this app in the ChatGPT settings.',
  plan: 'Your ChatGPT account cannot be used in other apps. This needs ChatGPT Plus or Pro.',
  'signed-out': 'Please sign in with ChatGPT again.',
  refused: 'ChatGPT did not accept this sign-in. Sign out and sign in again.',
  offline: 'No answer from ChatGPT. Check your internet connection.',
  busy: 'ChatGPT is not available right now. Try again in a moment.',
  failed: 'That did not work. Try again.',
}
const SIGN_IN_PROBLEMS = {
  declined: '',
  'no-plan':
    'You are signed in, but did not allow VopiShield to use your ChatGPT plan. Sign in again to allow it.',
  other:
    'That is a different ChatGPT account. Choose “Use a different account” to switch.',
  timeout: 'The sign-in took too long. Try again.',
  ended: 'The sign-in did not work. Try again.',
  failed: 'The sign-in did not work. Try again.',
}

interface Dependencies {
  account: Pick<
    ChatGptAccount,
    'signIn' | 'signOut' | 'cancel' | 'signedIn' | 'email'
  >
  chat: Pick<ChatGpt, 'send' | 'stop' | 'clear'>
  bridge: Pick<Bridge, 'start' | 'stop'>
  /** Remembers the user's choice about other AI apps. */
  saveBridge(on: boolean): void
  /** Hands the extension file to Claude. False when no app opens it. */
  openExtension(): Promise<boolean>
  openUrl(url: string): Promise<void>
  onChange(state: AssistantState): void
  /** For the log. Never holds tokens or what the user wrote. */
  onProblem(detail: string): void
}

/** The state behind the assistant panel. */
export class Assistant {
  readonly #deps: Dependencies
  #state: AssistantState

  constructor(deps: Dependencies) {
    this.#deps = deps
    this.#state = { ...INITIAL_ASSISTANT, ...this.#account() }
  }

  get state(): AssistantState {
    return this.#state
  }

  async act(action: AssistantAction): Promise<void> {
    const { account, chat } = this.#deps
    switch (action.type) {
      case 'sign-in':
        return this.#signIn(false)
      case 'sign-in-other':
        return this.#signIn(true)
      case 'cancel':
        return account.cancel()
      case 'sign-out': {
        chat.clear()
        const told = await account.signOut()
        this.#set({ ...this.#account(), welcome: false, messages: [] })
        if (!told)
          this.#say(
            'Signed out here, but OpenAI could not be reached. You can also disconnect VopiShield in the ChatGPT settings.',
          )
        return
      }
      case 'got-it':
        return this.#set({ welcome: false })
      case 'send':
        return this.#send(action.text)
      case 'stop':
        return chat.stop()
      case 'clear':
        chat.clear()
        return this.#set({ messages: [] })
      case 'usage':
        return this.#deps.openUrl(USAGE_URL)
      case 'bridge':
        return this.setBridge(action.on)
      case 'connect-claude':
        await this.setBridge(true)
        if (this.#state.bridge && !(await this.#deps.openExtension()))
          this.#say(
            'One more step: in the Claude app for Windows, open Settings, Extensions, Advanced settings, Install Extension, and choose VopiShield.mcpb from the folder that just opened.',
          )
    }
  }

  async setBridge(on: boolean): Promise<void> {
    if (!on) this.#deps.bridge.stop()
    const running = on && (await this.#deps.bridge.start())
    this.#deps.saveBridge(running)
    this.#set({ bridge: running })
    if (on && !running)
      this.#say('Other AI apps cannot connect now. Restart VopiShield.')
  }

  #account(): Pick<AssistantState, 'account' | 'email'> {
    const { signedIn, email } = this.#deps.account
    return { account: signedIn ? 'in' : 'out', email }
  }

  async #signIn(other: boolean): Promise<void> {
    if (this.#state.account === 'waiting') return
    this.#set({ account: 'waiting', messages: [] })
    try {
      const welcome = await this.#deps.account.signIn(other)
      this.#set({ ...this.#account(), welcome })
    } catch (error) {
      this.#set(this.#account())
      const reason = error instanceof AccountError ? error.reason : 'failed'
      this.#deps.onProblem(`sign-in ${reason}: ${String(error)}`)
      if (SIGN_IN_PROBLEMS[reason]) this.#say(SIGN_IN_PROBLEMS[reason])
    }
  }

  async #send(text: string): Promise<void> {
    if (this.#state.busy || this.#state.account !== 'in') return
    const before = [...this.#state.messages, { role: 'user' as const, text }]
    let answer = ''
    this.#set({ busy: true, messages: before })
    try {
      await this.#deps.chat.send(text, (delta) => {
        answer += delta
        this.#set({
          messages: [...before, { role: 'assistant', text: answer }],
        })
      })
    } catch (error) {
      const problem = error instanceof ChatError ? error.problem : 'failed'
      this.#deps.onProblem(`chat ${problem}: ${String(error)}`)
      if (problem === 'signed-out') this.#set(this.#account())
      this.#say(CHAT_PROBLEMS[problem], problem === 'limit' ? 'limit' : 'error')
    } finally {
      this.#set({ busy: false })
    }
  }

  #say(text: string, role: 'error' | 'limit' = 'error'): void {
    const messages = [...this.#state.messages, { role, text }]
    this.#set({ messages })
  }

  #set(change: Partial<AssistantState>): void {
    this.#state = { ...this.#state, ...change }
    this.#deps.onChange(this.#state)
  }
}
