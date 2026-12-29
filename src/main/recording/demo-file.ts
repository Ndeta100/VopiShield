import { closeSync, openSync, writeSync } from 'node:fs'
import { MAX_CHUNK_BYTES } from '../../shared/limits'

export interface DemoFile {
  write(data: ArrayBuffer): void
  close(): void
}

/** Opens a new file for the synthetic demo. Never overwrites an existing one. */
export function openDemoFile(path: string): DemoFile {
  let descriptor: number | null = openSync(path, 'wx')
  return {
    write(data) {
      if (
        descriptor === null ||
        !(data instanceof ArrayBuffer) ||
        data.byteLength > MAX_CHUNK_BYTES
      )
        throw new Error('Invalid chunk')
      const buffer = Buffer.from(data)
      for (let offset = 0; offset < buffer.length;) {
        const count = writeSync(descriptor, buffer, offset)
        if (!count) throw new Error('Incomplete write')
        offset += count
      }
    },
    close() {
      if (descriptor === null) return
      const target = descriptor
      descriptor = null
      closeSync(target)
    },
  }
}
