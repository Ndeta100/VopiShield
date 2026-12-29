import { execFile } from 'node:child_process'
import fs from 'node:fs'
import { join } from 'node:path'
import { app, safeStorage, session, shell } from 'electron'
import type { AssistantState, ToolCall } from '../../shared/assistant'
import { logger } from '../logger'
import { Assistant } from './assistant'
import { Bridge } from './bridge'
import { bridgePath } from './bridge-path'
import { ChatGpt } from './chatgpt'
import {
  accountSchema,
  ChatGptAccount,
  type Endpoints,
} from './chatgpt-account'
import { SecretFile } from './secret-file'

interface Options {
  runTool: (call: ToolCall) => Promise<string>
  onChange: (state: AssistantState) => void
  /** Replaced by the smoke test, which must not reach a real account. */
  test?: { endpoints: Endpoints; openUrl: (url: string) => Promise<void> }
}

/** Without an app for it, Windows would only ask which app to use. */
const hasApp = (extension: string) =>
  new Promise<boolean>((resolve) => {
    execFile(
      join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32\\reg.exe'),
      ['query', 'HKCR\\' + extension],
      { windowsHide: true },
      (error) => resolve(!error),
    )
  })

/** Hands the extension to Claude, or shows the file. */
async function openExtension(): Promise<boolean> {
  const root = app.isPackaged
    ? process.resourcesPath
    : join(app.getAppPath(), 'dist/mcp')
  const file = join(root, 'VopiShield.mcpb')
  if ((await hasApp('.mcpb')) && !(await shell.openPath(file))) return true
  shell.showItemInFolder(file)
  return false
}

export async function createAssistant(options: Options): Promise<Assistant> {
  const { runTool, onChange, test } = options
  const folder = app.getPath('userData')
  const settings = join(folder, 'assistant.json')
  // The dashboard is offline, so requests need a session of their own. It
  // keeps nothing on disk.
  const network = session.fromPartition('assistant')
  const request = ((url: string, init?: RequestInit) =>
    network.fetch(url, init)) as typeof fetch
  const openUrl = test?.openUrl ?? ((url) => shell.openExternal(url))
  const endpoints = test && { endpoints: test.endpoints }

  const account = await ChatGptAccount.open({
    file: new SecretFile(join(folder, 'chatgpt.bin'), accountSchema, {
      encrypt: (text) => safeStorage.encryptStringAsync(text),
      decrypt: async (data) =>
        (await safeStorage.decryptStringAsync(data)).result,
    }),
    fetch: request,
    openBrowser: openUrl,
    ...endpoints,
  })
  const assistant = new Assistant({
    account,
    chat: new ChatGpt({ account, fetch: request, runTool, ...endpoints }),
    bridge: new Bridge(bridgePath(), runTool),
    saveBridge: (bridge) =>
      fs.writeFileSync(settings, JSON.stringify({ bridge })),
    openExtension,
    openUrl,
    onChange,
    onProblem: (detail) => logger.warn('Assistant:', detail),
  })
  try {
    const saved = JSON.parse(fs.readFileSync(settings, 'utf8')) as {
      bridge?: unknown
    }
    if (saved.bridge === true)
      assistant
        .setBridge(true)
        .catch((error: unknown) => logger.warn('Assistant:', error))
  } catch {
    // Off until the user turns it on.
  }
  return assistant
}
