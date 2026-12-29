import { ipcMain, shell, type BrowserWindow } from 'electron'
import { z } from 'zod'
import { assistantActionSchema } from '../shared/assistant'
import {
  COVER_CAUSES,
  type IpcChannel,
  type IpcEvents,
  type IpcRequests,
} from '../shared/ipc'
import {
  coverStyleSchema,
  hidingSchema,
  idSchema,
  masksSchema,
  outputSchema,
  videoSettingsSchema,
} from '../shared/schemas'
import type { Assistant } from './assistant/assistant'
import type { ToolRunner } from './assistant/tool-runner'
import type { GuardClient } from './guard/guard-client'
import type { SpeakerList } from './recording/speakers'
import { logger } from './logger'
import type { Trimmer } from './recording/trimmer'
import type { StudioSession } from './studio-session'
import { checkForUpdate } from './updater'
import type { WindowPicker } from './window-picker'

/** Every payload is validated here, before any handler runs. */
const payloads = {
  windows: z.tuple([]),
  select: z.tuple([z.int().nonnegative(), idSchema]),
  disconnect: z.tuple([]),
  masks: z.tuple([idSchema, idSchema.max(0xffffffff), masksSchema]),
  hiding: z.tuple([hidingSchema]),
  style: z.tuple([coverStyleSchema]),
  status: z.tuple([]),
  alive: z.tuple([]),
  cover: z.tuple([z.enum(COVER_CAUSES)]),
  pause: z.tuple([z.boolean()]),
  trim: z.tuple([z.number().nonnegative(), z.number().positive()]),
  cancelTrim: z.tuple([]),
  preview: z.tuple([z.boolean()]),
  arm: z.tuple([idSchema]),
  pulse: z.tuple([idSchema]),
  frame: z.tuple([idSchema, idSchema]),
  begin: z.tuple([
    z.boolean(),
    videoSettingsSchema,
    outputSchema,
    z.int().nonnegative().nullable(),
  ]),
  write: z.tuple([z.instanceof(ArrayBuffer)]),
  finish: z.tuple([outputSchema]),
  speakers: z.tuple([]),
  play: z.tuple([]),
  reveal: z.tuple([]),
  discard: z.tuple([]),
  update: z.tuple([]),
  assistant: z.tuple([]),
  act: z.tuple([assistantActionSchema]),
  done: z.tuple([idSchema, z.string().max(4000)]),
} satisfies { [C in IpcChannel]: z.ZodType<IpcRequests[C]['args']> }

type Handlers = {
  [C in IpcChannel]: (
    ...args: IpcRequests[C]['args']
  ) => IpcRequests[C]['result'] | Promise<IpcRequests[C]['result']>
}

export function registerIpc(
  window: BrowserWindow,
  studio: StudioSession,
  guard: GuardClient,
  picker: WindowPicker,
  speakers: SpeakerList,
  onAlive: () => void,
  assistant: Assistant,
  tools: ToolRunner,
  trimmer: Trimmer,
): void {
  const handlers: Handlers = {
    windows: () => picker.list(window.getMediaSourceId()),
    select: (index, id) => {
      const handle = picker.take(index)
      return handle !== null && studio.select(handle, id)
    },
    disconnect: () => studio.disconnect(),
    masks: (id, revision, masks) => studio.updateMasks(id, revision, masks),
    hiding: (rules) => studio.setHiding(rules),
    style: (style) => studio.setStyle(style),
    status: () => guard.status,
    alive: onAlive,
    cover: (why) => {
      if (studio.recording && why !== 'change')
        logger.info('Covered by the dashboard:', why)
      return studio.cover()
    },
    pause: (on) => studio.pause(on),
    trim: (from, to) => trimmer.trim(from, to),
    cancelTrim: () => trimmer.cancel(),
    preview: (demo) => studio.preview(demo),
    arm: (session) => studio.arm(session),
    pulse: (session) => studio.pulse(session),
    frame: (session, sequence) => studio.approveDemoFrame(session, sequence),
    begin: (native, settings, target, speaker) =>
      studio.begin(native, settings, target, speakers.id(speaker)),
    write: (data) => studio.write(data),
    finish: (target) => studio.finish(target),
    speakers: () => speakers.list(),
    play: async () => {
      const file = studio.lastFile
      return file !== null && (await shell.openPath(file)) === ''
    },
    reveal: () => {
      const file = studio.lastFile
      if (file) shell.showItemInFolder(file)
      return file !== null
    },
    discard: async () => {
      const file = studio.lastFile
      if (!file) return false
      await shell.trashItem(file)
      studio.forgetLastFile()
      return true
    },
    update: () => checkForUpdate(() => studio.recording),
    assistant: () => assistant.state,
    act: (action) => assistant.act(action),
    done: (id, text) => tools.finish(id, text),
  }

  function register<C extends IpcChannel>(channel: C) {
    const schema = payloads[channel] as unknown as z.ZodType<
      IpcRequests[C]['args']
    >
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (event.senderFrame !== window.webContents.mainFrame)
        throw new Error('Unexpected sender')
      return handlers[channel](...schema.parse(args))
    })
  }
  for (const channel of Object.keys(payloads)) register(channel as IpcChannel)
}

export function sendEvent<E extends keyof IpcEvents>(
  window: BrowserWindow,
  event: E,
  ...args: IpcEvents[E]
): void {
  if (!window.isDestroyed() && !window.webContents.isDestroyed())
    window.webContents.send(event, ...args)
}
