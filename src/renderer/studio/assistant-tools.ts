import type { ToolCall } from '../../shared/assistant'
import { isBusy, isSharing, type StudioController } from './studio-controller'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Runs one call of an AI assistant and says in words what happened. */
export async function runTool(
  controller: StudioController,
  { name, input }: ToolCall,
): Promise<string> {
  const state = controller.getSnapshot()
  switch (name) {
    case 'get_status':
      return JSON.stringify(status(controller))
    case 'protect': {
      controller.updateHiding(input)
      const { page, hiding } = controller.getSnapshot()
      return hiding.browser && page === 'none' && input.browser
        ? 'Done. The window is not a browser, or none is chosen. Tabs will be hidden once a browser is chosen.'
        : 'Done.'
    }
    case 'hide_words': {
      const known = state.hiding.words
      const words = [...new Set([...known, ...input.words])]
      if (words.length > 50)
        return 'Not done: at most 50 words fit. The user can remove some.'
      controller.updateHiding({ words })
      return 'Done. These words are hidden wherever they are found.'
    }
    case 'set_cover_look':
      controller.updateStyle(input)
      return 'Done.'
    case 'set_video':
      if (isBusy(state))
        return 'Not done: something is recorded or shared. It has to stop first.'
      controller.updateSettings(input)
      return 'Done.'
    case 'start_recording': {
      if (state.phase !== 'idle') return 'It is already recording.'
      if (state.mode === 'covered' || state.mode === 'review')
        return 'Not done: the shield is on. Only the user can lift it, with Review window.'
      if (state.mode !== 'preview')
        return 'Not done: the user has to choose a window first.'
      await controller.startRecording()
      return controller.getSnapshot().phase === 'idle'
        ? 'Not started: the user closed the save window, or it failed.'
        : 'Recording.'
    }
    case 'stop_recording': {
      if (state.phase !== 'recording') return 'Nothing is being recorded.'
      await controller.stopRecording()
      while (controller.getSnapshot().phase === 'saving') await wait(100)
      return 'Stopped. The video is saved.'
    }
    case 'shield':
      controller.hide()
      return 'Done. All video is black until the user lifts the shield.'
  }
}

/** Never includes the window title, the hidden words or the speakers. */
function status(controller: StudioController) {
  const state = controller.getSnapshot()
  const { emails, cards, keys, browser, words } = state.hiding
  const { resolution, quality, fps, shape } = state.settings
  return {
    window_chosen: state.mode !== 'idle' && state.mode !== 'loading',
    window_is_browser: state.page !== 'none',
    shield_on: state.mode === 'covered' || state.mode === 'review',
    recording: state.phase === 'recording',
    seconds_recorded: state.seconds,
    sharing: isSharing(state),
    hiding: { emails, cards, keys, browser, number_of_words: words.length },
    can_read_text: state.hidden !== null,
    own_areas: state.masks.length,
    cover_look: state.style,
    video: { resolution, quality, fps, shape },
  }
}
