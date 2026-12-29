import { z } from 'zod'
import {
  ASSISTANT_TOOLS,
  parseToolCall,
  type ToolCall,
} from '../../shared/assistant'
import {
  AccountError,
  OPENAI,
  type ChatGptAccount,
  type Endpoints,
} from './chatgpt-account'

const INSTRUCTIONS = `You are the assistant inside VopiShield, a Windows app that records or shares one window and hides private parts of it in the video.
Help with VopiShield only. Use the tools to do what the user asks, then say in one or two short, plain sentences what changed. No markdown.
You cannot see the screen, the window title or the words that are hidden. If you need to know something, ask.
You can only add protection. To show something again, lift the shield, or turn sound on, the user has to use the switches in VopiShield: the Privacy tab for hiding, Review window for the shield, Sound next to the record button.
Automatic hiding can miss things. For anything that must never show, tell the user to drag an area over it in the preview and to watch the video before sharing it.
The Share tab offers a camera and a live window for Zoom, Teams, Discord and OBS.`

const TOOLS = [
  {
    type: 'namespace',
    name: 'vopishield',
    description: 'Controls the VopiShield window on this computer.',
    tools: Object.entries(ASSISTANT_TOOLS).map(
      ([name, { description, input }]) => ({
        type: 'function',
        name,
        description,
        parameters: { ...z.toJSONSchema(input), $schema: undefined },
        strict: false,
      }),
    ),
  },
]

/** Enough for any real request. Stops a model that keeps calling tools. */
const MAX_ROUNDS = 8
/** Older messages are dropped, so that a long chat stays quick. */
const MAX_HISTORY = 60
const SILENCE_MS = 90_000

export type ChatProblem =
  'limit' | 'plan' | 'signed-out' | 'refused' | 'offline' | 'busy' | 'failed'

export class ChatError extends Error {
  constructor(
    readonly problem: ChatProblem,
    detail: string = problem,
  ) {
    super(detail)
  }
}

const PROBLEMS: Record<string, ChatProblem> = {
  subscription_sharing_usage_limit_exceeded: 'limit',
  subscription_sharing_user_not_eligible: 'plan',
  subscription_sharing_usage_unavailable: 'busy',
  subscription_sharing_user_unavailable: 'busy',
  subscription_sharing_invalid_user: 'refused',
}
const modelsSchema = z.object({
  models: z.array(z.object({ slug: z.string(), visibility: z.string() })),
})
const callSchema = z.object({
  type: z.literal('function_call'),
  call_id: z.string(),
  name: z.string(),
  arguments: z.string(),
})
interface StreamEvent {
  type: string
  delta?: string
  item?: Record<string, unknown>
  code?: string
  message?: string
  response?: { error?: { code?: string; message?: string } | null }
}

interface Dependencies {
  account: Pick<ChatGptAccount, 'accessToken'>
  fetch: typeof fetch
  runTool(call: ToolCall): Promise<string>
  endpoints?: Endpoints
}

/** One conversation with the user's own ChatGPT plan. */
export class ChatGpt {
  readonly #deps: Dependencies
  readonly #endpoints: Endpoints
  #history: Record<string, unknown>[] = []
  #model: string | null = null
  #stop: AbortController | null = null

  constructor(deps: Dependencies) {
    this.#deps = deps
    this.#endpoints = deps.endpoints ?? OPENAI
  }

  clear(): void {
    this.stop()
    this.#history = []
    this.#model = null
  }

  stop(): void {
    this.#stop?.abort()
  }

  /** Answers one message. `onText` receives the answer while it is written. */
  async send(text: string, onText: (delta: string) => void): Promise<void> {
    const stop = new AbortController()
    this.#stop = stop
    const start = this.#history.length
    const history: Record<string, unknown>[] = [
      ...this.#history,
      { role: 'user', content: text },
    ]
    let wrote = false
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        // What it says before and after a step are two sentences.
        let gap = wrote ? '\n' : ''
        const items = await this.#respond(history, stop, (delta) => {
          onText(gap + delta)
          gap = ''
          wrote = true
        })
        history.push(...items)
        const calls = items.flatMap(
          (item) => callSchema.safeParse(item).data ?? [],
        )
        if (!calls.length) {
          this.#history = trim(history)
          return
        }
        for (const call of calls) {
          stop.signal.throwIfAborted()
          history.push({
            type: 'function_call_output',
            call_id: call.call_id,
            output: await this.#run(call.name, call.arguments),
          })
        }
      }
      throw new ChatError('failed', 'Too many steps')
    } catch (error) {
      // A half-finished turn would confuse the next one.
      this.#history.length = Math.min(this.#history.length, start)
      if (stop.signal.aborted && stop.signal.reason !== SILENT) return
      if (error instanceof AccountError)
        throw new ChatError(error.reason === 'ended' ? 'signed-out' : 'offline')
      if (error instanceof ChatError) throw error
      throw new ChatError('offline', String(error))
    } finally {
      if (this.#stop === stop) this.#stop = null
    }
  }

  async #run(name: string, text: string): Promise<string> {
    let input: unknown
    try {
      input = JSON.parse(text || '{}')
    } catch {
      return 'Not done: the input is not valid JSON.'
    }
    const call = parseToolCall(name, input)
    return call
      ? this.#deps.runTool(call)
      : 'Not done: this tool or input is not allowed.'
  }

  async #respond(
    input: object[],
    stop: AbortController,
    onText: (delta: string) => void,
  ): Promise<Record<string, unknown>[]> {
    let timer: NodeJS.Timeout | undefined
    const listen = () => {
      clearTimeout(timer)
      timer = setTimeout(() => stop.abort(SILENT), SILENCE_MS)
    }
    listen()
    try {
      this.#model ??= await this.#firstModel(stop.signal)
      const response = await this.#request('/responses', {
        method: 'POST',
        signal: stop.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.#model,
          instructions: INSTRUCTIONS,
          input,
          tools: TOOLS,
          // Required for a plan. Nothing is kept, so the reasoning of earlier
          // steps has to be sent along, encrypted.
          store: false,
          stream: true,
          include: ['reasoning.encrypted_content'],
        }),
      })
      if (!response.body) throw new ChatError('failed', 'No answer')
      const items: Record<string, unknown>[] = []
      for await (const event of events(response.body)) {
        listen()
        switch (event.type) {
          case 'response.output_text.delta':
            onText(event.delta ?? '')
            break
          case 'response.output_item.done':
            if (event.item) items.push(event.item)
            break
          case 'response.completed':
            return items
          case 'response.failed':
            throw toError(
              event.response?.error?.code,
              event.response?.error?.message,
            )
          case 'error':
            throw toError(event.code, event.message)
          case 'response.incomplete':
            throw new ChatError('failed', 'Incomplete answer')
        }
      }
      throw new ChatError('offline', 'The answer broke off')
    } finally {
      clearTimeout(timer)
    }
  }

  /** A token can be withdrawn early, so a rejected one is renewed once. */
  async #request(path: string, init: RequestInit): Promise<Response> {
    const { account, fetch } = this.#deps
    const attempt = (token: string) => {
      const headers = new Headers(init.headers)
      headers.set('authorization', `Bearer ${token}`)
      return fetch(this.#endpoints.api + path, { ...init, headers })
    }
    const token = await account.accessToken()
    let response = await attempt(token)
    if (response.status === 401)
      response = await attempt(await account.accessToken(token))
    if (!response.ok) throw await problemOf(response)
    return response
  }

  /** OpenAI sorts the models of a plan. The first is the usual choice. */
  async #firstModel(signal: AbortSignal): Promise<string> {
    const response = await this.#request('/models', { signal })
    const parsed = modelsSchema.safeParse(await response.json())
    const model = parsed.data?.models.find((one) => one.visibility === 'list')
    if (!model) throw new ChatError('plan', 'No model')
    return model.slug
  }
}

const SILENT = new Error('No answer')

/** Drops whole turns from the start: a tool result needs its call. */
function trim(history: Record<string, unknown>[]): Record<string, unknown>[] {
  let from = 0
  while (history.length - from > MAX_HISTORY) {
    const next = history.findIndex(
      (item, index) => index > from && item['role'] === 'user',
    )
    if (next < 0) break
    from = next
  }
  return history.slice(from)
}

const toError = (code = '', message = code) =>
  new ChatError(PROBLEMS[code] ?? 'failed', message)

async function problemOf(response: Response): Promise<ChatError> {
  const body: unknown = await response.json().catch(() => null)
  const { error } = (body ?? {}) as {
    error?: { code?: string; message?: string }
  }
  if (error?.code && PROBLEMS[error.code]) return toError(error.code)
  const byStatus: Record<number, ChatProblem> = {
    401: 'refused',
    403: 'plan',
    429: 'limit',
    503: 'busy',
  }
  return new ChatError(
    byStatus[response.status] ?? 'failed',
    `${response.status} ${error?.message ?? ''}`,
  )
}

/** Server-sent events: "data: {json}" lines with an empty line between them. */
async function* events(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<StreamEvent> {
  const decoder = new TextDecoder()
  let text = ''
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    text += decoder.decode(chunk, { stream: true })
    const blocks = text.split(/\r?\n\r?\n/)
    text = blocks.pop() ?? ''
    for (const block of blocks) {
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n')
      if (data && data !== '[DONE]') yield JSON.parse(data) as StreamEvent
    }
  }
}
