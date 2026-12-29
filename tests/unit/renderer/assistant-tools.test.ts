import { expect, test, vi } from 'vitest'
import { runTool } from '../../../src/renderer/studio/assistant-tools'
import {
  INITIAL_STATE,
  type StudioController,
  type StudioState,
} from '../../../src/renderer/studio/studio-controller'

function setup(change: Partial<StudioState> = {}) {
  let state: StudioState = { ...INITIAL_STATE, ...change }
  const set = (patch: Partial<StudioState>) => (state = { ...state, ...patch })
  const controller = {
    getSnapshot: () => state,
    updateHiding: vi.fn((hiding: object) =>
      set({ hiding: { ...state.hiding, ...hiding } }),
    ),
    updateStyle: vi.fn(),
    updateSettings: vi.fn(),
    startRecording: vi.fn(() => {
      set({ phase: 'recording' })
      return Promise.resolve()
    }),
    stopRecording: vi.fn(),
    hide: vi.fn(),
  }
  return {
    controller: controller as unknown as StudioController,
    controls: controller,
  }
}

test('the status holds nothing private', async () => {
  const { controller } = setup({
    mode: 'preview',
    sourceName: 'Inbox of Maria',
    speakers: ['Maria’s headphones'],
    hiding: { ...INITIAL_STATE.hiding, words: ['Kowalski'] },
  })
  const text = await runTool(controller, { name: 'get_status', input: {} })
  expect(JSON.parse(text)).toMatchObject({
    window_chosen: true,
    hiding: { number_of_words: 1 },
  })
  expect(text).not.toMatch(/Maria|Kowalski/)
})

test('words are added to the ones that are already hidden', async () => {
  const { controller, controls } = setup({
    hiding: { ...INITIAL_STATE.hiding, words: ['Ann'] },
  })
  const input = { words: ['Ann', 'Smith'] }
  const text = await runTool(controller, { name: 'hide_words', input })
  expect(controls.updateHiding).toHaveBeenCalledWith({
    words: ['Ann', 'Smith'],
  })
  expect(text).not.toContain('Smith')
})

test('recording needs a window and never lifts the shield', async () => {
  const call = { name: 'start_recording', input: {} } as const
  for (const mode of ['idle', 'covered', 'review'] as const) {
    const { controller, controls } = setup({ mode })
    expect(await runTool(controller, call)).toMatch(/^Not done/)
    expect(controls.startRecording).not.toHaveBeenCalled()
  }
  const { controller } = setup({ mode: 'preview' })
  expect(await runTool(controller, call)).toBe('Recording.')
})

test('video settings stay as they are while something runs', async () => {
  const { controller, controls } = setup({ phase: 'recording' })
  const call = { name: 'set_video', input: { fps: 30 } } as const
  expect(await runTool(controller, call)).toMatch(/^Not done/)
  expect(controls.updateSettings).not.toHaveBeenCalled()
})
