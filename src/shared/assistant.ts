import { z } from 'zod'
import { coverStyleSchema, hidingSchema, videoSettingsSchema } from './schemas'

/** The assistant may switch protection on. Only a person may switch it off. */
const on = z.literal(true).optional()

/**
 * Everything an AI assistant can do. Each tool hides more, changes how things
 * look, or starts something the user still confirms. None can show what is
 * hidden, lift the shield, turn sound on, or read the screen.
 */
export const ASSISTANT_TOOLS = {
  get_status: {
    description:
      'Tells what VopiShield does now: whether a window is chosen, what is hidden, and whether it records. It never includes window titles, hidden words or anything on the screen.',
    input: z.strictObject({}),
  },
  protect: {
    description:
      'Turns on automatic hiding. emails: email addresses. cards: payment card numbers. keys: passwords and access keys. browser: the tabs, address bar, bookmarks and side panels of a browser. Leave out what should stay as it is. Nothing can be turned off with this tool.',
    input: z.strictObject({ emails: on, cards: on, keys: on, browser: on }),
  },
  hide_words: {
    description:
      'Hides names or other words wherever they appear in the window. Only use words the user gave you. For a person, add the full name and each part of it.',
    input: z.strictObject({ words: hidingSchema.shape.words.min(1) }),
  },
  set_cover_look: {
    description:
      'Changes how hidden parts look. look: solid for a color or frosted for a look like blurred glass. color: such as #1f6bff.',
    input: coverStyleSchema.partial(),
  },
  set_video: {
    description:
      'Changes the video. resolution: original keeps every pixel, the others are heights. shape: window, or wide for 16:9. Not possible while something is recorded or shared.',
    input: videoSettingsSchema.omit({ audio: true }).partial(),
  },
  start_recording: {
    description:
      'Asks the user where to save the video and then records the chosen window. The user must have chosen a window in VopiShield first.',
    input: z.strictObject({}),
  },
  stop_recording: {
    description: 'Stops the recording and saves the file.',
    input: z.strictObject({}),
  },
  shield: {
    description:
      'Blacks out all video at once. Only the user can lift it again, in VopiShield.',
    input: z.strictObject({}),
  },
} as const satisfies Record<string, { description: string; input: z.ZodType }>

export type ToolName = keyof typeof ASSISTANT_TOOLS
export type ToolInput<N extends ToolName> = z.infer<
  (typeof ASSISTANT_TOOLS)[N]['input']
>
export type ToolCall = {
  [N in ToolName]: { name: N; input: ToolInput<N> }
}[ToolName]

/** Checks a call that comes from an AI model. Null when it is not allowed. */
export function parseToolCall(name: string, input: unknown): ToolCall | null {
  if (!Object.hasOwn(ASSISTANT_TOOLS, name)) return null
  const parsed = ASSISTANT_TOOLS[name as ToolName].input.safeParse(input)
  return parsed.success ? ({ name, input: parsed.data } as ToolCall) : null
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'error' | 'limit'
  text: string
}

export interface AssistantState {
  /** Out, waiting for the browser, or signed in with a ChatGPT plan. */
  account: 'out' | 'waiting' | 'in'
  /** Of the account in use, or the last one. Empty before the first. */
  email: string
  /** Shown once, after the first sign-in. */
  welcome: boolean
  messages: ChatMessage[]
  busy: boolean
  /** Other AI apps on this computer, such as Claude, may use the tools. */
  bridge: boolean
}

export const INITIAL_ASSISTANT: AssistantState = {
  account: 'out',
  email: '',
  welcome: false,
  messages: [],
  busy: false,
  bridge: false,
}

export const MAX_MESSAGE_LENGTH = 4000

export const assistantActionSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.enum([
      'sign-in',
      'sign-in-other',
      'cancel',
      'sign-out',
      'got-it',
      'stop',
      'clear',
      'usage',
      'connect-claude',
    ]),
  }),
  z.strictObject({
    type: z.literal('send'),
    text: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH),
  }),
  z.strictObject({ type: z.literal('bridge'), on: z.boolean() }),
])
export type AssistantAction = z.infer<typeof assistantActionSchema>
