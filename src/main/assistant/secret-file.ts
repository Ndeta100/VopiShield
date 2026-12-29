import fs from 'node:fs'

export interface Cipher {
  encrypt: (text: string) => Promise<Buffer>
  decrypt: (data: Buffer) => Promise<string>
}

/** One encrypted JSON file. Anything unreadable counts as missing. */
export class SecretFile<T> {
  constructor(
    private readonly file: string,
    private readonly schema: { parse(value: unknown): T },
    private readonly cipher: Cipher,
  ) {}

  async read(): Promise<T | null> {
    try {
      const text = await this.cipher.decrypt(fs.readFileSync(this.file))
      return this.schema.parse(JSON.parse(text))
    } catch {
      return null
    }
  }

  async write(value: T): Promise<void> {
    const data = await this.cipher.encrypt(JSON.stringify(value))
    // A power cut must not leave half a file.
    const next = this.file + '.new'
    fs.writeFileSync(next, data, { mode: 0o600 })
    fs.renameSync(next, this.file)
  }
}
