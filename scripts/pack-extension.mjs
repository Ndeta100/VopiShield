/**
 * Packs the MCP server as an extension that Claude installs with one click.
 * The format is a ZIP file: https://github.com/modelcontextprotocol/mcpb
 */
import { Buffer } from 'node:buffer'
import { readFileSync, writeFileSync } from 'node:fs'
import { crc32, deflateRawSync } from 'node:zlib'

const { version, license, repository } = JSON.parse(
  readFileSync('package.json', 'utf8'),
)
const url = repository.url.replace(/^git\+|\.git$/g, '')
const manifest = {
  manifest_version: '0.3',
  name: 'vopishield',
  display_name: 'VopiShield',
  version,
  description: 'Hide private things in your recordings, in your own words.',
  long_description:
    'Controls the VopiShield app on this computer: hide emails, names, card numbers or browser tabs, change how covers look, and start or stop a recording. It cannot show anything that is hidden and never sees your screen. VopiShield must be open, with "Other AI apps" turned on.',
  author: { name: 'VopiShield contributors', url },
  repository: { type: 'git', url: repository.url },
  icon: 'icon.png',
  server: {
    type: 'node',
    entry_point: 'server.mjs',
    mcp_config: { command: 'node', args: ['${__dirname}/server.mjs'] },
  },
  tools_generated: true,
  license,
  compatibility: { platforms: ['win32'], runtimes: { node: '>=20.0.0' } },
}
const files = [
  ['manifest.json', Buffer.from(JSON.stringify(manifest, null, 2))],
  ['server.mjs', readFileSync('dist/mcp/server.mjs')],
  ['icon.png', readFileSync('resources/icon.png')],
  ['LICENSE', readFileSync('LICENSE')],
]

const parts = []
const directory = []
let offset = 0
for (const [name, content] of files) {
  const data = deflateRawSync(content)
  const title = Buffer.from(name)
  // Shared by the entry and the directory: version, flags, method, time, sums.
  const about = Buffer.alloc(26)
  about.writeUInt16LE(20, 0)
  about.writeUInt16LE(8, 4)
  // A fixed date, so that the same source gives the same file.
  about.writeUInt16LE(0x5a21, 8)
  about.writeUInt32LE(crc32(content), 10)
  about.writeUInt32LE(data.length, 14)
  about.writeUInt32LE(content.length, 18)
  about.writeUInt16LE(title.length, 22)
  const tail = Buffer.alloc(14)
  tail.writeUInt32LE(offset, 10)
  directory.push(Buffer.from('PK\x01\x02\x14\0', 'latin1'), about, tail, title)
  parts.push(Buffer.from('PK\x03\x04', 'latin1'), about, title, data)
  offset += 4 + about.length + title.length + data.length
}
const index = Buffer.concat(directory)
const end = Buffer.alloc(22)
end.write('PK\x05\x06', 'latin1')
end.writeUInt16LE(files.length, 8)
end.writeUInt16LE(files.length, 10)
end.writeUInt32LE(index.length, 12)
end.writeUInt32LE(offset, 16)
writeFileSync('dist/mcp/VopiShield.mcpb', Buffer.concat([...parts, index, end]))
