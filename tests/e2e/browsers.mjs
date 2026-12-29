/**
 * Records real browsers while their tabs and address bar are hidden. Everything
 * that belongs to the browser is red and the page is green, so a red pixel in a
 * saved frame is a leak. Each browser runs with an empty profile of its own.
 */
import { Buffer } from 'node:buffer'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const FILES = process.env.ProgramFiles
const FILES_X86 = process.env['ProgramFiles(x86)']
export const BROWSERS = {
  firefox: path.join(FILES, 'Mozilla Firefox/firefox.exe'),
  chrome: path.join(FILES, 'Google/Chrome/Application/chrome.exe'),
  edge: path.join(FILES_X86, 'Microsoft/Edge/Application/msedge.exe'),
}

/** Changes all the time, so that there is always a new frame. */
function writePage(profile, title) {
  const file = path.join(profile, 'page.html')
  fs.writeFileSync(
    file,
    `<title>${title}</title><style>html{background:#00a000}</style>
    <script>let n=0;setInterval(()=>document.documentElement.style.background=
    n++%2?"#00a000":"#00b000",30)</script>`,
  )
  return pathToFileURL(file).href
}

async function retry(action) {
  for (let i = 0; ; i++) {
    try {
      return await action()
    } catch (error) {
      if (i > 60) throw error
      await wait(200)
    }
  }
}

/** Firefox answers to Marionette: length-prefixed JSON over a local socket. */
async function openFirefox(page, profile) {
  const port = 2900 + Math.floor(Math.random() * 90)
  fs.writeFileSync(
    path.join(profile, 'user.js'),
    [
      ['marionette.port', port],
      ['browser.shell.checkDefaultBrowser', false],
      ['browser.aboutwelcome.enabled', false],
      ['browser.startup.homepage_override.mstone', 'ignore'],
      ['datareporting.policy.dataSubmissionEnabled', false],
      ['browser.toolbars.bookmarks.visibility', 'never'],
      ['toolkit.cosmeticAnimations.enabled', false],
    ]
      .map((pref) => `user_pref(${JSON.stringify(pref).slice(1, -1)});`)
      .join('\n'),
  )
  const child = spawn(
    BROWSERS.firefox,
    ['-no-remote', '-profile', profile, '--marionette', page],
    {
      stdio: 'ignore',
      env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
    },
  )
  const socket = await retry(
    () =>
      new Promise((resolve, reject) => {
        const one = net.connect(port, '127.0.0.1', () => resolve(one))
        one.on('error', reject)
      }),
  )
  let received = Buffer.alloc(0)
  let serial = 0
  const waiting = new Map()
  socket.on('error', () => {})
  socket.on('data', (data) => {
    received = Buffer.concat([received, data])
    for (;;) {
      const colon = received.indexOf(':')
      const length = Number(received.subarray(0, colon))
      if (colon < 0 || received.length < colon + 1 + length) return
      const message = JSON.parse(
        received.subarray(colon + 1, colon + 1 + length),
      )
      received = received.subarray(colon + 1 + length)
      if (Array.isArray(message)) waiting.get(message[1])?.(message)
    }
  })
  const command = async (name, params = {}) => {
    const id = ++serial
    const body = Buffer.from(JSON.stringify([0, id, name, params]))
    const reply = new Promise((resolve) => waiting.set(id, resolve))
    socket.write(Buffer.concat([Buffer.from(body.length + ':'), body]))
    const [, , error, result] = await reply
    if (error) throw Error(error.message)
    return result
  }
  const run = (script) =>
    command('WebDriver:ExecuteScript', { script, args: [] })
  await command('WebDriver:NewSession')
  await command('Marionette:SetContext', { value: 'chrome' })
  await run(`
    window.resizeTo(1000, 700)
    const css = \`#navigator-toolbox, #navigator-toolbox *, .urlbarView, .urlbarView *,
      #sidebar-box, #sidebar-box *, #sidebar-main {
        background: #e00000 !important; color: #e00000 !important; opacity: 1 !important }\`
    const uri = Services.io.newURI('data:text/css,' + encodeURIComponent(css))
    window.windowUtils.loadSheet(uri, window.windowUtils.AUTHOR_SHEET)`)
  return {
    child,
    steps: [
      [
        'bookmarks bar',
        'setToolbarVisibility(document.getElementById("PersonalToolbar"), true)',
      ],
      [
        'new tab',
        'gBrowser.selectedTab = gBrowser.addTrustedTab("about:blank")',
      ],
      ['tab back', 'gBrowser.removeCurrentTab()'],
      ['address suggestions', 'gURLBar.focus(); gURLBar.search("a")'],
      [
        'suggestions closed',
        'gURLBar.view.close(); gBrowser.selectedBrowser.focus()',
      ],
      ['history sidebar', 'SidebarController.show("viewHistorySidebar")'],
      ['sidebar closed', 'SidebarController.hide()'],
      [
        'no bookmarks bar',
        'setToolbarVisibility(document.getElementById("PersonalToolbar"), false)',
      ],
      ['reload', 'gBrowser.selectedBrowser.reload()'],
    ].map(([name, script]) => [name, () => run(script)]),
    close: () =>
      Promise.race([
        command('Marionette:Quit', { flags: ['eForceQuit'] }),
        wait(1500),
      ]),
  }
}

/** Chrome and Edge answer to the DevTools protocol. */
async function openChromium(page, profile, kind) {
  fs.mkdirSync(path.join(profile, 'Default'), { recursive: true })
  const child = spawn(
    BROWSERS[kind],
    [
      '--user-data-dir=' + profile,
      '--remote-debugging-port=0',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-sync',
      '--install-autogenerated-theme=230,0,0',
      '--window-size=1000,700',
      '--window-position=120,120',
      page,
    ],
    { stdio: 'ignore' },
  )
  const [port, address] = await retry(() => {
    const text = fs.readFileSync(
      path.join(profile, 'DevToolsActivePort'),
      'utf8',
    )
    if (!text.includes('/')) throw Error('Not ready')
    return text.trim().split('\n')
  })
  const socket = new globalThis.WebSocket(`ws://127.0.0.1:${port}${address}`)
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = reject
  })
  let serial = 0
  const waiting = new Map()
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data)
    waiting.get(message.id)?.(message)
  }
  const command = async (method, params = {}, sessionId) => {
    const id = ++serial
    const reply = new Promise((resolve) => waiting.set(id, resolve))
    socket.send(JSON.stringify({ id, method, params, sessionId }))
    const { error, result } = await reply
    if (error) throw Error(error.message)
    return result
  }
  const { targetInfos } = await command('Target.getTargets')
  const first = targetInfos.find(({ url }) => url === page)
  // Its settings page can switch the bookmarks bar of all tabs.
  const { targetId } = await command('Target.createTarget', {
    url: 'chrome://settings',
    background: true,
  })
  const { sessionId } = await command('Target.attachToTarget', {
    targetId,
    flatten: true,
  })
  const bookmarks = (on) => async () => {
    const { result } = await command(
      'Runtime.evaluate',
      {
        expression: `(async()=>{
          const { setPref, getAllPrefs } = chrome.settingsPrivate
          await setPref('bookmark_bar.show_on_all_tabs', ${on}, '')
          const prefs = await getAllPrefs()
          // Chrome replaced that switch with a list: always, or on new tabs.
          if (prefs.some(({ key }) => key === 'bookmark_bar.visibility_state'))
            await setPref('bookmark_bar.visibility_state', ${on ? 0 : 1}, '')
          return true
        })()`,
        awaitPromise: true,
        returnByValue: true,
      },
      sessionId,
    )
    if (result.value !== true) throw Error('No bookmarks bar')
  }
  let tab
  return {
    child,
    steps: [
      ['bookmarks bar', bookmarks(true)],
      [
        'new tab',
        async () => (tab = await command('Target.createTarget', { url: page })),
      ],
      ['no bookmarks bar', bookmarks(false)],
      [
        'tab back',
        async () => {
          await command('Target.activateTarget', { targetId: first.targetId })
          await command('Target.closeTarget', tab)
        },
      ],
      ['bookmarks bar again', bookmarks(true)],
    ],
    close: () => Promise.race([command('Browser.close'), wait(1500)]),
  }
}

/** Counts the red pixels of every frame, and the green ones. */
function count(ffmpeg, file) {
  const run = (...args) =>
    spawnSync(ffmpeg, args, { windowsHide: true, maxBuffer: 2 ** 31 - 1 })
  const [, width, height] = /Video:.* (\d+)x(\d+)/
    .exec(run('-i', file).stderr.toString())
    .map(Number)
  const plane = (name) =>
    run(
      '-v',
      'error',
      '-i',
      file,
      '-vf',
      `extractplanes=${name}`,
      '-f',
      'rawvideo',
      '-',
    ).stdout
  const red = plane('v')
  const size = (width / 2) * (height / 2)
  const frames = []
  for (let start = 0; start + size <= red.length; start += size) {
    const frame = { red: 0, page: 0 }
    for (let i = 0; i < size; i++) {
      frame.red += red[start + i] > 150
      frame.page += red[start + i] < 100
    }
    frames.push(frame)
  }
  return frames
}

/**
 * How many of the frames show enough red. A recording starts with a short dark
 * cover, so a few without any are normal.
 */
export const redShare = (frames, least) =>
  frames.filter(({ red }) => red >= least).length / frames.length

export async function verifyBrowser(kind, studio) {
  if (!fs.existsSync(BROWSERS[kind]))
    return console.log(`${kind} skipped: not installed`)
  const title = `Shield${kind}${Date.now()}`
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), `vopi-${kind}-`))
  const open = kind === 'firefox' ? openFirefox : openChromium
  const browser = await open(writePage(profile, title), profile, kind)
  try {
    await wait(1500)
    await studio.pick(title)
    await studio.until('document.getElementById("tabs")')
    const pressed = 'document.getElementById("tabs").ariaPressed==="true"'
    if (await studio.js(pressed)) await studio.click('tabs')
    await studio.configure('original', 60, 'window')

    /** Records while the browser changes. */
    async function record(steps, pause) {
      await studio.record()
      const start = performance.now()
      const marks = []
      await wait(pause)
      for (const [name, act] of steps) {
        marks.push([name, performance.now() - start])
        await act()
        await wait(pause)
      }
      const file = await studio.finish()
      const frames = count(studio.ffmpeg, file)
      if (process.env.VOPI_KEEP)
        fs.copyFileSync(
          file,
          `${process.env.VOPI_KEEP}-${kind}-${steps.length}.mp4`,
        )
      fs.unlinkSync(file)
      return { frames, marks }
    }
    const control = await record([], 1200)
    await studio.click('tabs')
    await studio.until(pressed)
    await wait(1500)
    if (process.env.VOPI_KEEP) await studio.shot(`browser-${kind}.png`)
    const { frames, marks } = await record(browser.steps, 900)
    const leaks = frames.flatMap(({ red }, index) =>
      red > 3 ? [[index, red]] : [],
    )
    // The page must have made room for a toolbar, or nothing was tested.
    const areas = frames.map((one) => one.page).filter((area) => area > 1000)
    const moved = Math.min(...areas) < 0.98 * Math.max(...areas)
    const shown = frames.filter((one) => one.page > 1000).length / frames.length
    console.log(kind, {
      frames: frames.length,
      leaks: leaks.length,
      control: redShare(control.frames, 1000),
      moved,
      pageShown: Math.round(shown * 100) + '%',
    })
    if (leaks.length) {
      console.log(
        'Steps',
        marks
          .map(([name, at]) => `${name} ${Math.round(at * 0.06)}`)
          .join(', '),
      )
      console.log(
        'Leaks',
        leaks
          .slice(0, 30)
          .map((one) => one.join(':'))
          .join(' '),
      )
    }
    if (redShare(control.frames, 1000) < 0.8)
      throw Error(
        `${kind}: the test is blind: ` +
          control.frames.map(({ red }) => red).join(' '),
      )
    if (leaks.length) throw Error(`${kind}: tabs or address were visible`)
    if (!moved) throw Error(`${kind}: no toolbar appeared`)
    if (shown < 0.6) throw Error(`${kind}: the page is missing`)
    await studio.click('tabs')
  } finally {
    await studio.disconnect()
    await browser.close().catch(() => {})
    browser.child.kill()
    await wait(500)
    fs.rmSync(profile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 200,
    })
  }
}
