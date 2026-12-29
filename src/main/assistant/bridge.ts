import { createServer, type Server, type Socket } from 'node:net'
import { z } from 'zod'
import { parseToolCall, type ToolCall } from '../../shared/assistant'

const requestSchema = z.object({
  id: z.int(),
  name: z.string(),
  input: z.unknown(),
})
const MAX_LINE = 64 * 1024
const MAX_CLIENTS = 4

/** Lets AI apps on this computer use the assistant tools, if the user agrees. */
export class Bridge {
  readonly #clients = new Set<Socket>()
  #server: Server | null = null

  constructor(
    private readonly path: string,
    private readonly runTool: (call: ToolCall) => Promise<string>,
  ) {}

  /** Resolves to false when it cannot run, such as when it already does. */
  start(): Promise<boolean> {
    if (this.#server) return Promise.resolve(true)
    const server = createServer((socket) => this.#serve(socket))
    server.maxConnections = MAX_CLIENTS
    this.#server = server
    return new Promise((resolve) => {
      server.once('listening', () => resolve(true))
      server.on('error', () => {
        if (this.#server === server) this.#server = null
        resolve(false)
      })
      server.listen(this.path)
    })
  }

  stop(): void {
    this.#server?.close()
    this.#server = null
    for (const socket of this.#clients) socket.destroy()
  }

  #serve(socket: Socket): void {
    this.#clients.add(socket)
    socket.on('close', () => this.#clients.delete(socket))
    socket.on('error', () => socket.destroy())
    socket.setEncoding('utf8')
    let text = ''
    socket.on('data', (data) => {
      text += String(data)
      const lines = text.split('\n')
      text = lines.pop() ?? ''
      if (text.length > MAX_LINE) return socket.destroy()
      for (const line of lines) void this.#answer(socket, line)
    })
  }

  async #answer(socket: Socket, line: string): Promise<void> {
    let request: z.infer<typeof requestSchema>
    try {
      request = requestSchema.parse(JSON.parse(line))
    } catch {
      socket.destroy()
      return
    }
    const call = parseToolCall(request.name, request.input)
    const text = call
      ? await this.runTool(call)
      : 'Not done: this tool or input is not allowed.'
    if (!socket.destroyed)
      socket.write(JSON.stringify({ id: request.id, text }) + '\n')
  }
}
