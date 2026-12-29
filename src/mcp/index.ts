/**
 * Runs inside another AI app, such as Claude, and passes its tool calls to the
 * open VopiShield window. It has no access to pictures, files or accounts.
 */
import { connect } from 'node:net'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { version } from '../../package.json'
import { bridgePath } from '../main/assistant/bridge-path'
import { ASSISTANT_TOOLS, type ToolName } from '../shared/assistant'

const CLOSED =
  'VopiShield does not answer. Ask the user to open VopiShield and to turn on "Other AI apps" in its Assistant tab.'
/** The user may be choosing a file name. */
const TIMEOUT_MS = 5 * 60_000

/** One connection per call: VopiShield can be closed and opened in between. */
function call(name: string, input: unknown): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = connect(bridgePath())
    const finish = (text: string | null) => {
      clearTimeout(timer)
      socket.destroy()
      resolve(text)
    }
    const timer = setTimeout(() => finish(null), TIMEOUT_MS)
    socket.on('error', () => finish(null))
    socket.on('close', () => finish(null))
    socket.on('connect', () =>
      socket.write(JSON.stringify({ id: 1, name, input }) + '\n'),
    )
    let received = ''
    socket.setEncoding('utf8')
    socket.on('data', (data) => {
      received += String(data)
      // The answer is a single line.
      if (!received.endsWith('\n')) return
      try {
        finish((JSON.parse(received) as { text: string }).text)
      } catch {
        finish(null)
      }
    })
  })
}

const server = new McpServer(
  { name: 'vopishield', title: 'VopiShield', version },
  {
    instructions:
      'VopiShield records or shares one window and hides private parts of it. These tools can add protection and control the recording. They cannot show anything that is hidden and never return what is on the screen.',
  },
)
for (const name of Object.keys(ASSISTANT_TOOLS) as ToolName[]) {
  const { description, input } = ASSISTANT_TOOLS[name]
  server.registerTool(
    name,
    {
      description,
      inputSchema: input,
      annotations: {
        readOnlyHint: name === 'get_status',
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (args: unknown) => {
      const text = await call(name, args ?? {})
      return {
        content: [{ type: 'text' as const, text: text ?? CLOSED }],
        isError: text === null,
      }
    },
  )
}
await server.connect(new StdioServerTransport())
