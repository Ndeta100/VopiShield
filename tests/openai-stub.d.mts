import type { Account, Endpoints } from '../src/main/assistant/chatgpt-account'

type Item = Record<string, unknown>
export interface OpenAiStub {
  url: string
  endpoints: Endpoints
  next: {
    scope?: string
    nonce?: string
    subject?: string
    deny?: boolean
    expires?: number
    error?: string
    status?: number
    stream?: 'broken' | 'limit'
  }
  requests: { input: Item[]; tools: Item[]; instructions: string }[]
  counts: { refresh: number; revoke: number; authorize: number }
  /** The one token that is accepted. */
  access: string
  authorized: Record<string, string>[]
  answer: (input: Item[]) => Item[] | Promise<Item[]>
  close(): Promise<void>
}
export function startOpenAi(): Promise<OpenAiStub>
export function say(text: string): Item
export function use(name: string, input: object): Item
export type { Account }
