/** Uses the assistant in the real app, with a stand-in for OpenAI. */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { say, startOpenAi, use } from '../openai-stub.mjs'

export async function verifyAssistant({
  js,
  click,
  until,
  endpoints,
  root,
  shot,
}) {
  const openai = await startOpenAi()
  Object.assign(endpoints, openai.endpoints)
  const has = (text) =>
    `document.body.innerText.includes(${JSON.stringify(text)})`
  const ask = async (text) => {
    await until('document.querySelector("[aria-label=Send]")')
    await js(`(()=>{
      const box=document.getElementById('ask')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(box,${JSON.stringify(text)})
      box.dispatchEvent(new Event('input',{bubbles:true}))
    })()`)
    await js('document.querySelector(".composer button").click()')
  }
  try {
    await click('tab-assistant')
    await until('document.getElementById("chatgpt")')
    await shot('assistant-start.png')
    await click('chatgpt')
    await until(has("You're using your ChatGPT plan"))
    await shot('assistant-welcome.png')
    await js(
      'Array.from(document.querySelectorAll(".card button")).find(el=>el.innerText==="Got it").click()',
    )

    openai.answer = (input) =>
      input.at(-1).type === 'function_call_output'
        ? [
            say(
              'Done. Your name and email addresses are hidden, with a frosted look. Watch the video before you share it.',
            ),
          ]
        : [
            use('hide_words', { words: ['John Smith', 'John', 'Smith'] }),
            use('protect', { emails: true }),
            use('set_cover_look', { look: 'frosted' }),
          ]
    await ask('Hide my name, John Smith, and make it look like a blur')
    await until(has('Watch the video before you share it.'))
    await until('document.querySelectorAll(".words li").length>=3')
    await until('document.getElementById("cover-look-frosted").checked')
    await new Promise((resolve) => setTimeout(resolve, 2500))
    await shot('assistant-chat.png')
    const sent = JSON.stringify(openai.requests)
    if (sent.includes('ShieldDummy') || sent.includes('20481'))
      throw Error('The window reached the AI service')

    // Switching protection off is refused, whatever the model tries.
    openai.answer = (input) =>
      input.at(-1).type === 'function_call_output'
        ? [say('Result: ' + input.at(-1).output)]
        : [use('protect', { emails: false })]
    await ask('Show my email again')
    await until(has('Result: Not done'))

    await until('document.querySelector("[aria-label=Send]")')
    openai.next = { stream: 'limit' }
    await ask('And my address')
    await until(has('Usage limit reached'))
    await shot('assistant-limit.png')
    openai.next = {}

    // Claude and other apps reach the same tools through their own process.
    await js('document.querySelector("[aria-label=\\"Start again\\"]").click()')
    await until('document.querySelector(".card input[role=switch]")')
    await js('document.querySelector(".card input[role=switch]").click()')
    await until('document.querySelector(".card input[role=switch]").checked')
    const claude = await openMcp(root)
    const tools = (await claude.request('tools/list')).tools
    if (tools.length !== 8) throw Error('Wrong tools')
    const status = await claude.use('get_status')
    if (
      !/"window_chosen":true/.test(status) ||
      /ShieldDummy|Smith/.test(status)
    )
      throw Error('Wrong status: ' + status)
    if ((await claude.use('start_recording')) !== 'Recording.')
      throw Error('Recording did not start')
    await until(has('Stop recording'))
    if (!(await claude.use('stop_recording')).includes('saved'))
      throw Error('Recording did not stop')
    await claude.use('shield')
    await until(has('Privacy shield on'))
    if (!(await claude.use('start_recording')).startsWith('Not done'))
      throw Error('An AI app lifted the shield')
    await js('document.querySelector(".card input[role=switch]").click()')
    await until('!document.querySelector(".card input[role=switch]").checked')
    if (!(await claude.use('get_status')).includes('does not answer'))
      throw Error('Other apps still reach VopiShield')
    claude.close()

    await click('sign-out')
    await until('document.getElementById("chatgpt")')
    if (openai.counts.revoke !== 1) throw Error('The sign-in was not ended')
    console.log('Assistant passed: sign-in, tools, refusals, other apps')
  } catch (error) {
    console.log(
      'FAILED',
      error,
      await js('document.getElementById("panel-assistant")?.innerText'),
      JSON.stringify(openai.requests.map((r) => r.input)),
    )
    throw error
  } finally {
    await click('cover-look-solid')
    // One at a time: each click works on the list that is shown.
    while (await js('Boolean(document.querySelector(".words button"))')) {
      await js('document.querySelector(".words button").click()')
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    await click('tab-areas')
    await openai.close()
  }
}

/** Speaks MCP with the extension, as Claude does. */
async function openMcp(root) {
  const child = spawn('node', [path.join(root, 'dist/mcp/server.mjs')], {
    stdio: ['pipe', 'pipe', 'inherit'],
    windowsHide: true,
  })
  const waiting = new Map()
  child.on('exit', () => {
    for (const answer of waiting.values())
      answer({ error: { message: 'The extension stopped' } })
  })
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line)
    waiting.get(message.id)?.(message)
  })
  const write = (message) =>
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  let serial = 0
  const request = async (method, params = {}) => {
    const id = ++serial
    const reply = new Promise((resolve) => waiting.set(id, resolve))
    write({ id, method, params })
    const { result, error } = await reply
    if (error) throw Error(error.message)
    return result
  }
  await request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'smoke', version: '1' },
  })
  write({ method: 'notifications/initialized' })
  return {
    request,
    use: async (name) =>
      (await request('tools/call', { name, arguments: {} })).content[0].text,
    close: () => child.kill(),
  }
}
