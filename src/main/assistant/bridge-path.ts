import { createHash } from 'node:crypto'
import { userInfo } from 'node:os'

/**
 * Where other AI apps of the same user reach VopiShield. Windows only lets the
 * user, administrators and the system write to it. One line of JSON per
 * message: {id, name, input} and {id, text}.
 */
export function bridgePath(): string {
  const user = createHash('sha256').update(userInfo().username).digest('hex')
  return (
    process.env['VOPISHIELD_PIPE'] ??
    `\\\\.\\pipe\\vopishield-assistant-${user.slice(0, 16)}`
  )
}
