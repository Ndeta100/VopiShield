import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { GuardStatus } from '../../shared/ipc'

export type GuardFault = 'shortcut' | 'timeout' | 'window' | 'offline'
export interface GuardReply {
  type: string
  value: number
}
export interface GuardClient {
  readonly pid: number | undefined
  readonly status: GuardStatus
  /** Resolves to null once the guard is offline. */
  request(command: string): Promise<GuardReply | null>
  close(): void
}

const MAX_QUEUED = 8
const STARTUP_TIMEOUT_MS = 5000
const REPLY_TIMEOUT_MS = 750
const EVENTS: Record<string, GuardFault> = {
  '!shortcut': 'shortcut',
  '!timeout': 'timeout',
  '!window': 'window',
}

/**
 * Starts the native admission guard. Any protocol violation, timeout or exit
 * takes it offline for good: recording stays disabled until a restart.
 */
export function launchGuard(
  binary: string,
  onFault: (reason: GuardFault, session: number) => void,
): GuardClient {
  const child = spawn(binary, [], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  let dead = false
  let ready = false
  let shortcut = false
  const queue: ((reply: GuardReply | null) => void)[] = []

  function fail() {
    if (dead) return
    dead = true
    child.kill()
    for (const finish of queue.splice(0)) finish(null)
    onFault('offline', 0)
  }
  child.on('error', fail)
  child.once('exit', fail)
  child.stdin.on('error', fail)
  child.stdout.on('error', fail)

  createInterface({ input: child.stdout }).on('line', (line) => {
    if (dead) return
    const match = /^(!?[A-Za-z]+) (\d+)$/.exec(line)
    if (!match) return fail()
    const type = match[1]!
    const value = Number(match[2])
    if (type === 'READY' && !ready) {
      ready = true
      shortcut = value === 1
      return
    }
    const event = EVENTS[type]
    if (event) return onFault(event, value)
    const finish = queue.shift()
    if (!finish) return fail()
    finish({ type, value })
  })

  return {
    pid: child.pid,
    close: fail,
    get status() {
      return { online: ready && !dead, shortcut: shortcut && !dead }
    },
    request(command) {
      if (dead) return Promise.resolve(null)
      if (queue.length >= MAX_QUEUED) {
        fail()
        return Promise.resolve(null)
      }
      return new Promise((resolve) => {
        const timer = setTimeout(
          fail,
          ready ? REPLY_TIMEOUT_MS : STARTUP_TIMEOUT_MS,
        )
        queue.push((reply) => {
          clearTimeout(timer)
          resolve(reply)
        })
        child.stdin.write(command + '\n')
      })
    },
  }
}
