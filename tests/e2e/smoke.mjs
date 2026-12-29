/**
 * End-to-end check on real Windows capture and encoding. Main runs it when an
 * unpackaged build starts with --shield-test. It records synthetic windows,
 * decodes the files and samples pixels around every interruption.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, desktopCapturer } from 'electron'
import { verifyAssistant } from './assistant.mjs'
import { redShare, verifyBrowser } from './browsers.mjs'
import { createFlowTests } from './flow.mjs'
import { soak } from './soak.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

export default async function smoke({
  window: win,
  guard,
  directory,
  ffmpeg,
  openAi,
  pausePreview,
}) {
  let file = path.join(directory, 'sample.webm')
  const screenshots = path.join(app.getAppPath(), 'dist/screenshots')
  fs.mkdirSync(screenshots, { recursive: true })
  // The dashboard's content policy blocks media, so decode in a blank window.
  const decoder = new BrowserWindow({
    show: false,
    webPreferences: { backgroundThrottling: false },
  })
  await decoder.loadURL('about:blank')
  const decode = (code) => decoder.webContents.executeJavaScript(code, true)
  const wc = win.webContents
  const js = (code) => wc.executeJavaScript(code, true)
  const click = (id) => js('document.getElementById("' + id + '").click()')
  async function until(code) {
    for (let i = 0; i < 80; i++) {
      if (await js('Boolean(' + code + ')')) return
      await wait(100)
    }
    throw Error(
      'Timed out: ' +
        code +
        ' ' +
        (await js('document.querySelector("p[role=status]").textContent')),
    )
  }
  await until('window.shield && document.querySelector("#demo")')
  // The first picture also needs the typeface.
  await js('document.fonts.ready.then(()=>0)')
  await wait(600)
  fs.writeFileSync(
    path.join(screenshots, 'preview.png'),
    (await wc.capturePage()).toPNG(),
  )
  const inlineScriptRan = await js(`(()=>{
    const script=document.createElement('script')
    script.textContent='window.injected=true'
    document.body.append(script)
    return window.injected===true
  })()`)
  if (inlineScriptRan) throw Error('Content security policy is not enforced')
  await click('demo')
  await until('!document.querySelector("#mask").disabled')
  const pos = await js(
    'document.querySelector("canvas").getBoundingClientRect().toJSON()',
  )
  for (const [type, x, y] of [
    ['mouseDown', 100, 465],
    ['mouseMove', 520, 570],
    ['mouseUp', 520, 570],
  ]) {
    wc.sendInputEvent({
      type,
      button: 'left',
      clickCount: 1,
      x: Math.round(pos.x + (x * pos.width) / 1280),
      y: Math.round(pos.y + (y * pos.height) / 720),
    })
    await wait(80)
  }
  await until('document.querySelector(".list .remove")')
  await click('record')
  await until('document.body.innerText.includes("Stop recording")')
  await wait(1000)
  wc.send('cover', 'shortcut', 0)
  await until('document.body.innerText.includes("Review window")')
  await js('document.querySelector(".empty button").click()')
  await until('document.body.innerText.includes("Resume output")')
  await wait(1500)
  await click('record')
  await until('document.body.innerText.includes("Recording saved")')
  console.log('size', fs.statSync(file).size)
  const url =
    'data:video/webm;base64,' + fs.readFileSync(file).toString('base64')
  const result = await decode(`(async()=>{
    const v=document.createElement('video')
    v.src='${url}';v.muted=true
    const c=document.createElement('canvas');c.width=1280;c.height=720
    const g=c.getContext('2d',{willReadFrequently:true})
    let masked=false,covered=false,frames=0
    function sample(){
      g.drawImage(v,0,0)
      const pixel=(x,y)=>g.getImageData(x,y,1,1).data[0]
      if(pixel(110,125)>160){
        if(covered)throw Error('Review leaked into recording')
        if(pixel(130,490)>32)throw Error('Missing mask')
        masked=true
      }else if(masked && pixel(110,125)<45)covered=true
      frames++
    }
    await v.play()
    while(!v.ended && frames<240){sample();await new Promise(r=>setTimeout(r,40))}
    return {masked,covered,frames}
  })()`)
  console.log('Decoded video', result)
  if (!result.masked || !result.covered)
    throw Error('Recording verification failed')
  fs.unlinkSync(file)
  file = path.join(directory, 'sample.mp4')
  let title
  async function createTarget(width, height) {
    const window = new BrowserWindow({
      backgroundColor: '#c82882',
      webPreferences: { backgroundThrottling: false },
      width,
      height,
      autoHideMenuBar: true,
    })
    title = 'ShieldDummy' + Date.now()
    await window.loadURL(
      'data:text/html,' +
        encodeURIComponent(
          '<title>' +
            title +
            '</title><body style="background:rgb(200,40,130)">Synthetic window</body>',
        ),
    )
    await wait(600)
    return window
  }
  async function record(id) {
    await until('!document.querySelector("#record").disabled')
    await click(id)
    await until('document.body.innerText.includes("Stop recording")')
  }
  async function share(id, on) {
    await until(`document.getElementById("${id}")?.disabled===false`)
    await click(id)
    // Without a source, the panel goes away once nothing is shared.
    const label = on ? 'Stop' : 'Start'
    await until(
      `(document.getElementById("${id}")?.textContent??"Start")==="${label}"`,
    )
  }
  async function shieldReviewResume() {
    await click('shield')
    await until('document.body.innerText.includes("Review window")')
    await wait(900)
    await js('document.querySelector(".empty button").click()')
    await until('document.querySelector(".review button")')
    await js('document.querySelector(".review button").click()')
    await until('!document.querySelector(".review")')
  }

  /** Names only: thumbnails of every open window can block for seconds. */
  async function listLive() {
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: 0, height: 0 },
    })
    return sources.filter(({ name }) => name === 'VopiShield Live Output')
  }

  /** Records lines one pixel wide. They must survive in the saved file. */
  async function verifyDetail() {
    const window = await createTarget(701, 903)
    await window.webContents.executeJavaScript(
      'document.body.style.cssText="margin:0;background:repeating-linear-gradient(90deg,#000 0 "+1/devicePixelRatio+"px,#fff 0 "+2/devicePixelRatio+"px);height:100vh";0',
    )
    await pickTarget(false)
    await configure('original', 60, 'window')
    await record('record')
    await wait(1500)
    await click('record')
    await until('document.body.innerText.includes("Recording saved")')
    const source = await js(
      '(()=>{const c=document.getElementById("wgc").content.firstElementChild;return [c.width,c.height]})()',
    )
    const run = (...args) =>
      spawnSync(ffmpeg, args, { windowsHide: true, maxBuffer: 1 << 26 })
    const [, width, height] =
      /Video:.* (\d+)x(\d+)/.exec(run('-i', file).stderr.toString()) ?? []
    const { stdout } = run(
      '-v',
      'error',
      '-ss',
      '1',
      '-i',
      file,
      '-frames:v',
      '1',
      '-vf',
      'format=gray,crop=200:1:200:500',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'gray',
      '-',
    )
    let contrast = 0
    for (let i = 1; i < stdout.length; i++)
      contrast += Math.abs(stdout[i] - stdout[i - 1]) / (stdout.length - 1)
    fs.unlinkSync(file)
    window.destroy()
    console.log('Detail', { source, video: [+width, +height], contrast })
    if (+width - source[0] > 1 || +height - source[1] > 1 || +width < source[0])
      throw Error('The video does not have the size of the window')
    if (!(contrast > 180)) throw Error('Fine detail was lost')
  }

  /**
   * Private text is red and everything else is black. A red pixel in a saved
   * frame is a leak. The page scrolls, and new text appears on its own.
   */
  async function verifyHiding(look = 'solid') {
    await click('cover-look-' + look)
    const window = await createTarget(1000, 720)
    // Assembled here, so that secret scanners do not report this file.
    const key = ['sk', 'proj', 'Zt5Rk9QmX2bVn7LwPc4HdJ8sFy3G'].join('-')
    await window.webContents.executeJavaScript(`(()=>{
      const secrets=['maria.lopez@example.com','4111 1111 1111 1111','${key}','j.tamm@northwind.co.uk','Kowalski']
      const plain=['Meeting moved to Tuesday','View all comments and replies','Order 20481 shipped','The quick brown fox jumps']
      document.body.style.cssText='margin:0;background:#fff;color:#111;font:15px Segoe UI;overflow:hidden'
      // Its own layer: colored edges on sharp text would look like a leak.
      document.body.innerHTML='<main style="will-change:transform">'+Array.from({length:120},(_,i)=>'<div style="height:34px;padding-left:'+(20+i*37%200)+'px">'+plain[i%4]+(i%3?'':' <b style="font-weight:400;color:#e00000">'+secrets[i/3%5]+'</b>')+'</div>').join('')+'</main>'
      const popup=document.createElement('div')
      popup.style.cssText='will-change:transform;position:fixed;right:20px;top:300px;padding:12px;background:#eee;color:#e00000'
      window.scroller=setInterval(()=>{
        scrollBy(0,3)
        if(scrollY%90===0){popup.textContent='code-'+scrollY+'@example.com';popup.isConnected?popup.remove():document.body.append(popup)}
      },16)
      return 0
    })()`)
    await js(`(()=>{
      const input=document.querySelector('.hiding input[type=text]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Kowalski')
      input.dispatchEvent(new Event('input',{bubbles:true}))
    })()`)
    await js('document.querySelector(".hiding form button").click()')
    await pickTarget(false)
    await until('document.body.innerText.includes("Private text found")')
    await configure('original', 60, 'window')

    /** Records and counts the red and the dark pixels of every frame. */
    async function measure(duration) {
      await record('record')
      await wait(duration)
      await click('record')
      await until('document.body.innerText.includes("Recording saved")')
      const run = (...args) =>
        spawnSync(ffmpeg, args, { windowsHide: true, maxBuffer: 1 << 30 })
      const [, width, height] = /Video:.* (\d+)x(\d+)/
        .exec(run('-i', file).stderr.toString())
        .map(Number)
      const plane = (name) =>
        run(
          ...['-v', 'error', '-i', file, '-vf', `extractplanes=${name}`],
          ...['-f', 'rawvideo', '-'],
        ).stdout
      const chroma = plane('v')
      const luma = plane('y')
      const size = (width / 2) * (height / 2)
      const frames = []
      for (let start = 0; start + size <= chroma.length; start += size) {
        const frame = { red: 0, dark: 0 }
        // Skip the title bar of the test window.
        for (let i = 20 * width; i < size; i++)
          frame.red += chroma[start + i] > 150
        for (let i = 40 * width; i < 4 * size; i += 3)
          frame.dark += luma[4 * start + i] > 30 && luma[4 * start + i] < 120
        frames.push(frame)
      }
      if (process.env.VOPI_KEEP)
        fs.copyFileSync(file, `${process.env.VOPI_KEEP}-${duration}.mp4`)
      fs.unlinkSync(file)
      return frames
    }
    const hidden = await measure(6000)
    // The same page without hiding, or a blind test would pass too.
    const switches =
      'document.querySelectorAll(".hiding input[role=switch]").forEach(el=>el.click())'
    await js(switches)
    await js('document.querySelector(".words button").click()')
    await wait(300)
    const visible = await measure(1000)
    await js(switches)
    window.destroy()

    const leaks = hidden.flatMap(({ red }, index) =>
      red > 3 ? [`${index}:${red}`] : [],
    )
    const least = (list, key) => Math.min(...list.map((frame) => frame[key]))
    await click('cover-look-solid')
    console.log('Hiding', {
      look,
      frames: hidden.length,
      leaks: leaks.length,
      text: least(hidden.slice(9), 'dark'),
      control: redShare(visible, 300),
    })
    if (leaks.length) console.log('Leaks', leaks.slice(0, 20).join(' '))
    if (hidden.length < 120 || least(hidden.slice(9), 'dark') < 300)
      throw Error('Ordinary text is missing')
    if (redShare(visible, 300) < 0.8)
      throw Error('The test is blind: ' + visible.map((f) => f.red).join(' '))
    if (leaks.length) throw Error('Private text was visible')
  }

  /** Hides an area during a recording and checks every saved frame. */
  async function verifyLiveMasks() {
    const window = await createTarget(490, 310)
    await pickTarget()
    await record('record')
    await wait(1000)
    await drawNative(0.4, 0.65, 1)
    await wait(1000)
    fs.writeFileSync(
      path.join(screenshots, 'masking.png'),
      (await wc.capturePage()).toPNG(),
    )
    await removeNative(0, 0)
    await wait(700)
    await click('record')
    await until('document.body.innerText.includes("Recording saved")')
    window.destroy()
    const colors = (x, y) => {
      const { stdout } = spawnSync(
        ffmpeg,
        [
          '-v',
          'error',
          '-i',
          file,
          '-vf',
          `scale=1280:720,crop=2:2:${x}:${y},scale=1:1`,
          '-f',
          'rawvideo',
          '-pix_fmt',
          'rgb24',
          '-',
        ],
        { windowsHide: true },
      )
      const seen = []
      for (let i = 0; i < stdout.length; i += 3) {
        const [red, , blue] = stdout.subarray(i, i + 3)
        const now = red > 150 ? 'pink' : blue > 24 ? 'cover' : 'black'
        if (seen.at(-1) !== now) seen.push(now)
      }
      return seen.join()
    }
    // Players assume BT.709. The page is rgb(200,40,130).
    const { stdout: pixel } = spawnSync(
      ffmpeg,
      [
        '-v',
        'error',
        '-ss',
        '0.7',
        '-i',
        file,
        '-frames:v',
        '1',
        '-vf',
        'scale=in_color_matrix=bt709:in_range=tv,format=rgb24,crop=2:2:iw*0.3:ih*0.8,scale=1:1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-',
      ],
      { windowsHide: true },
    )
    console.log('Saved color', [...pixel])
    if ([200, 40, 130].some((want, i) => !(Math.abs(pixel[i] - want) <= 6)))
      throw Error('Colors changed')
    const inside = colors(640, 400)
    const outside = colors(400, 600)
    fs.unlinkSync(file)
    console.log('Masks while recording', { inside, outside })
    // The recording starts covered. After that nothing may interrupt it.
    if (inside !== 'cover,pink,black,pink' || outside !== 'cover,pink')
      throw Error('Editing masks disturbed the recording')
  }

  /** Watches the shared window the way OBS or Zoom would: by capturing it. */
  async function verifyLiveOutput() {
    // Another copy of the app may have its own live window open.
    const existing = new Set((await listLive()).map(({ id }) => id))
    const window = await createTarget(490, 310)
    await pickTarget()
    await share('live', true)
    // A recording can start and stop without touching the live window.
    await record('record')
    const recordingStarted = Date.now()
    fs.writeFileSync(
      path.join(screenshots, 'sharing.png'),
      (await wc.capturePage()).toPNG(),
    )
    const viewer = new BrowserWindow({
      show: false,
      webPreferences: { partition: 'live-viewer', backgroundThrottling: false },
    })
    viewer.webContents.session.setPermissionRequestHandler(
      (_wc, _type, reply) => reply(true),
    )
    viewer.webContents.session.setPermissionCheckHandler(() => true)
    await viewer.loadFile(path.join(app.getAppPath(), 'tests/e2e/blank.html'))
    const findOutput = async () =>
      (await listLive()).find(({ id }) => !existing.has(id))
    const { id: outputId } = await findOutput()
    await viewer.webContents.executeJavaScript(
      `(async()=>{
        const stream=await navigator.mediaDevices.getUserMedia({video:{mandatory:{chromeMediaSource:'desktop',chromeMediaSourceId:${JSON.stringify(outputId)}}}})
        window.video=document.createElement('video');video.muted=true;video.srcObject=stream;await video.play()
        window.canvas=new OffscreenCanvas(64,40)
        window.pixel=()=>{const c=canvas.getContext('2d',{willReadFrequently:true});c.drawImage(video,0,0,64,40);return [...c.getImageData(32,28,1,1).data]}
      })()`,
      true,
    )
    const center = async () => {
      if (!(await findOutput())) return 'missing'
      const [red, green, blue] =
        await viewer.webContents.executeJavaScript('pixel()')
      return red > 160 && green < 90
        ? 'video'
        : red < 55 && blue < 75
          ? 'cover'
          : 'other'
    }
    async function expectOutput(state) {
      let seen
      for (let i = 0; i < 25; i++) {
        seen = await center()
        if (seen === state) return
        await wait(150)
      }
      throw Error(`Live output: expected ${state}, saw ${seen}`)
    }
    await expectOutput('video')
    await wait(Math.max(0, 1500 - (Date.now() - recordingStarted)))
    await click('record')
    await until('document.body.innerText.includes("Recording saved")')
    await expectOutput('video')
    const { status, stderr } = spawnSync(
      ffmpeg,
      ['-v', 'error', '-i', file, '-f', 'null', '-'],
      { encoding: 'utf8', windowsHide: true },
    )
    if (status !== 0 || stderr) throw Error('Parallel recording: ' + stderr)
    fs.unlinkSync(file)
    await click('shield')
    await expectOutput('cover')
    await js('document.querySelector(".empty button").click()')
    await until('document.querySelector(".review button")')
    await wait(500)
    await expectOutput('cover')
    await js('document.querySelector(".review button").click()')
    await expectOutput('video')
    window.destroy()
    await expectOutput('cover')
    await share('live', false)
    await expectOutput('missing')
    viewer.destroy()
    console.log(
      'Live output passed: video, cover, private review, resume, source loss',
    )
  }

  const playTone = (window) =>
    window.webContents.executeJavaScript(
      `(()=>{const a=new AudioContext(),o=a.createOscillator(),g=a.createGain()
        g.gain.value=0.02;o.connect(g).connect(a.destination);o.start()
        return a.resume()})()`,
      true,
    )

  /** Needs a second playback device, so it is skipped on most CI machines. */
  async function verifySharedSound() {
    const window = await createTarget(490, 310)
    await playTone(window)
    await pickTarget()
    const devices = await js('window.shield.speakers()')
    if (!devices.length) {
      window.destroy()
      return console.log('Shared sound skipped: no second playback device')
    }
    await until(
      'document.querySelector("#sound").closest(".share").querySelectorAll("option").length>1',
    )
    await js(`(()=>{
      const select=document.querySelector("#sound").closest(".share").querySelector("select")
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(select,"0")
      select.dispatchEvent(new Event("change",{bubbles:true}))
    })()`)
    await share('sound', true)
    console.log('Shared sound on', Date.now())
    await wait(1500)
    await click('shield')
    console.log('Shared sound covered', Date.now())
    await wait(1500)
    await share('sound', false)
    window.destroy()
    console.log('Shared sound passed')
  }

  /** Opens the camera in a separate browser session, like a video app does. */
  async function verifyCamera() {
    const setup = path.join(app.getAppPath(), 'build/VopiCameraSetup.exe')
    if (spawnSync(setup, ['status'], { windowsHide: true }).status !== 0)
      return console.log('Camera skipped: VopiShield Camera is not installed')
    if (fs.readdirSync('\\\\.\\pipe\\').includes('VopiShieldCamera-v1'))
      return console.log('Camera skipped: another copy of the app is using it')
    const window = await createTarget(490, 310)
    await pickTarget()
    await share('camera', true)

    const viewer = new BrowserWindow({
      show: false,
      webPreferences: {
        partition: 'camera-viewer',
        backgroundThrottling: false,
      },
    })
    viewer.webContents.session.setPermissionRequestHandler(
      (_wc, _type, reply) => reply(true),
    )
    viewer.webContents.session.setPermissionCheckHandler(() => true)
    await viewer.loadFile(path.join(app.getAppPath(), 'tests/e2e/blank.html'))
    const view = (code) => viewer.webContents.executeJavaScript(code, true)
    const size = await view(`(async()=>{
      const all=await navigator.mediaDevices.enumerateDevices()
      const one=all.find(d=>d.kind==='videoinput'&&d.label.startsWith('VopiShield Camera'))
      if(!one)throw Error('Camera not listed: '+all.map(d=>d.label))
      const stream=await navigator.mediaDevices.getUserMedia({video:{deviceId:{exact:one.deviceId},width:1280,height:720}})
      window.video=document.createElement('video');video.muted=true;video.srcObject=stream;await video.play()
      window.canvas=new OffscreenCanvas(64,36)
      window.pixel=()=>{const c=canvas.getContext('2d',{willReadFrequently:true});c.drawImage(video,0,0,64,36);return [...c.getImageData(32,25,1,1).data]}
      return [video.videoWidth,video.videoHeight]
    })()`)
    async function expectCamera(state) {
      let seen
      for (let i = 0; i < 40; i++) {
        const [red, green, blue] = (seen = await view('pixel()'))
        const now =
          red > 160 && green < 90
            ? 'video'
            : red < 55 && blue < 75
              ? 'cover'
              : ''
        if (now === state) return
        await wait(50)
      }
      throw Error(`Camera: expected ${state}, saw ${seen}`)
    }
    await expectCamera('video')
    const pressed = Date.now()
    await click('shield')
    await expectCamera('cover')
    const delay = Date.now() - pressed
    await js('document.querySelector(".empty button").click()')
    await until('document.querySelector(".review button")')
    await wait(500)
    await expectCamera('cover')
    await js('document.querySelector(".review button").click()')
    await expectCamera('video')
    window.destroy()
    await expectCamera('cover')
    await share('camera', false)
    viewer.destroy()
    console.log('Camera passed', { size, coverDelayMs: delay })
  }

  async function verifyCrashRecovery(hang = false) {
    const window = await createTarget(490, 310)
    await pickTarget()
    await record('record')
    await wait(800)
    const reloaded = new Promise((resolve) =>
      wc.once('did-finish-load', resolve),
    )
    // A frozen dashboard never reports that it is gone.
    if (hang) void js('for(;;);').catch(() => {})
    else wc.forcefullyCrashRenderer()
    await reloaded
    await until('document.body.innerText.includes("Protected")')
    await until(
      'document.body.innerText.includes("Record a window, not your secrets")',
    )
    window.destroy()
    await wait(500)
    // Fails when the new page runs but has no picture.
    await wc.capturePage()
    const { status, stderr } = spawnSync(
      ffmpeg,
      ['-v', 'error', '-i', file, '-f', 'null', '-'],
      { encoding: 'utf8', windowsHide: true },
    )
    if (status !== 0 || stderr)
      throw Error('Crash left a broken file: ' + stderr)
    fs.unlinkSync(file)
    console.log(
      `${hang ? 'Hang' : 'Crash'} recovery passed: file finalized, dashboard covered`,
    )
  }

  /** Plays a quiet tone and checks that covering also silences the file. */
  async function verifySound() {
    const window = await createTarget(490, 310)
    await playTone(window)
    await pickTarget()
    await configure(720, 30)
    await click('video-audio')
    await record('record')
    await wait(1200)
    await shieldReviewResume()
    await wait(1200)
    await click('record')
    await until('document.body.innerText.includes("Recording saved")')
    await click('video-audio')
    window.destroy()
    const { stderr } = spawnSync(
      ffmpeg,
      [
        '-hide_banner',
        '-i',
        file,
        '-af',
        'silencedetect=n=-60dB:d=0.4',
        '-f',
        'null',
        '-',
      ],
      { encoding: 'utf8', windowsHide: true },
    )
    const silences = [...stderr.matchAll(/silence_duration: ([\d.]+)/g)].map(
      (match) => Number(match[1]),
    )
    const [, minutes, seconds] = /Duration: \d+:(\d+):([\d.]+)/.exec(stderr)
    const length = Number(minutes) * 60 + Number(seconds)
    console.log('App sound', { length, silences })
    if (!/Audio: aac/.test(stderr)) throw Error('No audio track')
    if (!silences.some((duration) => duration > 0.8))
      throw Error('Sound was not muted while covered')
    if (silences.reduce((sum, duration) => sum + duration, 0) > length - 1.5)
      throw Error('App sound is missing')
    fs.unlinkSync(file)
  }

  const target = await createTarget(490, 310)
  async function pickTarget(bright = true) {
    await js('document.querySelector(".source").click()')
    await until(
      'Array.from(document.querySelectorAll("dialog button span")).some(el=>el.textContent.includes("' +
        title +
        '"))',
    )
    await js(
      'Array.from(document.querySelectorAll("dialog button span")).find(el=>el.textContent.includes("' +
        title +
        '")).click()',
    )
    await until(
      'document.querySelector(".source").innerText.includes("' + title + '")',
    )
    if (bright)
      await until(
        'document.querySelector("canvas").getContext("2d").getImageData(1280,720,1,1).data[0]>170',
      )

    await until('document.querySelector("#mask")?.disabled===false')
  }
  await pickTarget()
  if (
    !(await js(
      'document.querySelectorAll("canvas").length===1 && !document.getElementById("wgc").content.firstElementChild.isConnected',
    ))
  )
    throw Error('Native surface entered the page')
  // Inspect the texture receiver before the canvas compositor applies its second mask.
  const nativePixel = (x, y) => `(()=>{
    const c=document.getElementById("wgc").content.firstElementChild
    const scale=Math.min(1280/c.width,720/c.height)
    return Array.from(c.getContext("2d").getImageData(Math.floor(c.width/2+(${x}-640)/scale),Math.floor(c.height/2+(${y}-360)/scale),1,1).data)
  })()`
  const black = (x, y) => nativePixel(x, y) + '.join(",")==="0,0,0,255"'
  async function drawNative(low, high, count) {
    const bounds = await js(
      'document.querySelector("canvas").getBoundingClientRect().toJSON()',
    )
    for (const [type, x, y] of [
      // Starting inside an existing area would move it instead.
      ['mouseDown', high, high],
      ['mouseMove', low, low],
      ['mouseUp', low, low],
    ]) {
      wc.sendInputEvent({
        type,
        button: 'left',
        clickCount: 1,
        x: Math.round(
          bounds.x +
            (x === 0 ? 7 : x === 1 ? bounds.width - 7 : x * bounds.width),
        ),
        y: Math.round(
          bounds.y +
            (y === 0 ? 7 : y === 1 ? bounds.height - 7 : y * bounds.height),
        ),
      })
      await wait(80)
    }

    await until(
      'document.querySelectorAll(".list .remove").length===' +
        count +
        '&&!document.querySelector("#record").disabled',
    )
  }
  async function removeNative(index, count) {
    await js(
      'document.querySelectorAll(".list .remove")[' + index + '].click()',
    )
    await until(
      'document.querySelectorAll(".list .remove").length===' +
        count +
        '&&!document.querySelector("#record").disabled',
    )
  }
  await until(nativePixel(640, 360) + '[0]>170')
  await drawNative(0.42, 0.58, 1)
  await until(black(640, 360))
  await until(nativePixel(400, 350) + '[0]>170')
  await drawNative(0.5, 0.7, 2)
  await until(black(720, 400) + '&&' + black(830, 460))
  await removeNative(0, 1)
  await until(nativePixel(570, 330) + '[0]>170 && ' + black(720, 400))
  await removeNative(0, 0)
  await until(nativePixel(720, 400) + '[0]>170')
  await drawNative(0, 1, 1)
  await until(`(()=>{
    const c=document.getElementById("wgc").content.firstElementChild
    const pixels=c.getContext("2d").getImageData(0,0,c.width,c.height).data
    return pixels.length>0&&pixels.every((v,i)=>v===(i%4===3?255:0))
  })()`)
  await removeNative(0, 0)
  await drawNative(0.42, 0.58, 1)
  await until(black(640, 360))
  console.log(
    'GPU pixels verified before compositing: addition, overlap, removal, full mask and reapply',
  )
  /** Pictures of every screen, to look at. They are never committed. */
  async function takePictures() {
    const shot = async (name) => {
      await wait(450)
      const picture = await wc.capturePage()
      fs.writeFileSync(path.join(screenshots, name), picture.toPNG())
    }
    const window = await createTarget(900, 640)
    await window.webContents.executeJavaScript(`(()=>{
      document.body.style.cssText='margin:0;padding:22px 34px;background:#fff;color:#1c2033;font:17px/2.3 Segoe UI'
      document.body.innerHTML='<h2 style="margin:0">Customer notes</h2>'+[
        'Maria called about her order. She will write again on Tuesday.',
        'Contact: maria.lopez@example.com',
        'Payment card: 4111 1111 1111 1111',
        'Delivery to building 7, third floor, before 16:00.',
        'Second contact: j.tamm@northwind.co.uk',
        'Password: summer-2026-orders',
        'Next step: send the updated offer and close the ticket.'
      ].map(line=>'<div>'+line+'</div>').join('')
      return 0
    })()`)
    await pickTarget(false)
    await until('document.body.innerText.includes("Private text found")')
    await wait(500)
    await shot('look-areas.png')
    await click('tab-settings')
    await shot('look-settings.png')
    await record('record')
    await click('tab-share')
    await wait(1200)
    await shot('look-recording.png')
    await click('shield')
    await shot('look-shield.png')
    await click('record')
    await until('document.body.innerText.includes("Recording saved")')
    await js('document.querySelector(".empty button").click()')
    await click('tab-settings')
    await click('theme-light')
    await js(
      'document.querySelector("[data-accent=blue][name=accent]").click()',
    )
    await shot('look-light.png')
    await js('document.querySelector(".source").click()')
    await shot('look-picker.png')
    window.destroy()
  }

  const browser = (kind) => () =>
    verifyBrowser(kind, {
      js,
      click,
      until,
      ffmpeg,
      configure,
      async pick(name) {
        title = name
        await pickTarget(false)
      },
      record: () => record('record'),
      async finish() {
        await click('record')
        await until('document.body.innerText.includes("Recording saved")')
        return file
      },
      disconnect: () =>
        js('document.querySelector("[aria-label^=Disconnect]")?.click()'),
      shot: async (name) =>
        fs.writeFileSync(
          path.join(screenshots, name),
          (await wc.capturePage()).toPNG(),
        ),
    })
  /** The chosen color must arrive exactly, in the preview and in the file. */
  async function verifyStyles() {
    const window = await createTarget(490, 310)
    await pickTarget()
    await js('document.querySelector("[data-color=blue]").click()')
    await drawNative(0.4, 0.65, 1)
    const blue = nativePixel(640, 380) + '.join(",")==="31,107,255,255"'
    await until(blue)
    await record('record')
    await wait(900)
    await click('cover-look-frosted')
    // Only the pink page is around the area, so the fill is a kind of pink.
    await until(`(([r,g,b])=>r>g+60&&b>g+20)(${nativePixel(640, 380)})`)
    await wait(900)
    fs.writeFileSync(
      path.join(screenshots, 'frosted.png'),
      (await wc.capturePage()).toPNG(),
    )
    await click('record')
    await until('document.body.innerText.includes("Recording saved")')
    const { stdout } = spawnSync(
      ffmpeg,
      [
        ...['-v', 'error', '-i', file, '-vf', 'crop=2:2:iw/2:ih*0.53'],
        ...['-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'],
      ],
      { windowsHide: true, maxBuffer: 1 << 26 },
    )
    const near = (at, color) =>
      color.every((value, i) => Math.abs(stdout[at + i] - value) < 14)
    const middle = 12 * Math.round(stdout.length / 12 / 4)
    console.log('Cover color', [...stdout.subarray(middle, middle + 3)])
    if (!near(middle, [31, 107, 255])) throw Error('Wrong cover color')
    if (near(stdout.length - 12, [31, 107, 255])) throw Error('Not frosted')
    fs.unlinkSync(file)
    await click('cover-look-solid')
    await js('document.querySelector("[data-color=black]").click()')
    window.destroy()
  }

  const assistant = async () => {
    const window = await createTarget(900, 560)
    await window.webContents.executeJavaScript(
      'document.body.style.cssText="margin:0;padding:40px;background:#fff;color:#151a2e;font:20px/2 Segoe UI";document.body.innerHTML="<b>Order 20481</b><div>Contact: John Smith, sales team</div><div>Reply to john.smith@example.com before Friday.</div>";0',
    )
    await pickTarget(false)
    await verifyAssistant({
      js,
      click,
      until,
      endpoints: openAi,
      root: app.getAppPath(),
      shot: async (name) => {
        await wait(400)
        const picture = await wc.capturePage()
        fs.writeFileSync(path.join(screenshots, name), picture.toPNG())
      },
    })
    fs.unlinkSync(file)
    window.destroy()
  }
  const flow = createFlowTests({
    ...{ js, until, click, record, configure, createTarget, pickTarget },
    ...{ drawNative, playTone, ffmpeg, file },
    screenshot: async (name) =>
      fs.writeFileSync(
        path.join(screenshots, name + '.png'),
        (await wc.capturePage()).toPNG(),
      ),
  })
  const parts = {
    // Far from `crash`: two failures in a row end the app on purpose.
    hang: () => verifyCrashRecovery(true),
    assistant,
    styles: verifyStyles,
    frosted: () => verifyHiding('frosted'),
    firefox: browser('firefox'),
    chrome: browser('chrome'),
    edge: browser('edge'),
    detail: verifyDetail,
    hiding: () => verifyHiding(),
    masks: verifyLiveMasks,
    resize: flow.verifyResize,
    resized: flow.verifyResizedText,
    trim: flow.verifyPauseAndTrim,
    live: verifyLiveOutput,
    sound: verifySound,
    shared: verifySharedSound,
    camera: verifyCamera,
    crash: () => verifyCrashRecovery(),
    pictures: takePictures,
  }
  if (process.env.VOPI_SOAK) {
    target.destroy()
    await wait(300)
    const window = await createTarget(
      ...(process.env.VOPI_SIZE ?? '1200x800').split('x').map(Number),
    )
    await window.webContents.executeJavaScript(
      'setInterval(()=>{document.title=document.title;document.body.style.borderTop=(Date.now()%9)+"px solid #000"},40);0',
    )
    await soak(Number(process.env.VOPI_SOAK), {
      js,
      wait,
      async start() {
        await pickTarget(false)
        await configure('original', 60, 'window')
        await record('record')
        await share('live', true)
        // Another copy of the app may already run the camera.
        const camera = await share('camera', true).then(
          () => true,
          () => false,
        )
        const second = await js(`(()=>{
          const s=document.querySelector("#sound").closest(".share").querySelector("select")
          if(s.options.length<2)return false
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(s,"0")
          s.dispatchEvent(new Event("change",{bubbles:true}));return true
        })()`)
        if (second) await share('sound', true)
        return [
          'file',
          'live',
          ...(camera ? ['camera'] : []),
          ...(second ? ['sound'] : []),
        ]
      },
    })
    return app.exit(0)
  }
  // Some parts alone, for quick work on them: VOPI_ONLY=detail,masks
  if (process.env.VOPI_ONLY) {
    target.destroy()
    await wait(300)
    for (const part of process.env.VOPI_ONLY.split(',')) await parts[part]()
    return app.exit(0)
  }
  if (await js('document.getElementById("program")!==null'))
    throw Error('Recorder should not use the renderer')
  // Put a cyan tile only on the visible preview. It must never enter the feed.
  await js(`(()=>{
    const g=document.querySelector("canvas").getContext("2d")
    const draw=g.drawImage
    g.drawImage=function(...args){
      draw.apply(this,args)
      this.fillStyle='#00ffff'
      this.fillRect(480,250,40,40)
    }
  })()`)
  await until(
    'document.querySelector("canvas").getContext("2d").getImageData(1000,540,1,1).data[2]===255',
  )
  async function configure(resolution, fps, shape = 'wide') {
    await js(`(() => {
      for (const option of ['resolution-${resolution}','fps-${fps}','shape-${shape}'])
        document.getElementById('video-'+option).click()
    })()`)
  }
  await configure(1080, 60)
  await click('tab-settings')
  await wait(300)
  fs.writeFileSync(
    path.join(screenshots, 'settings.png'),
    (await wc.capturePage()).toPNG(),
  )
  await click('tab-areas')
  await click('record')
  await until('document.body.innerText.includes("Stop recording")')
  await until('document.body.innerText.includes("1920 × 1080 · 60 fps")')
  await wait(850)
  pausePreview(true)
  await wait(120)
  await target.webContents.executeJavaScript(
    'document.body.style.background="yellow"',
  )
  target.setBackgroundColor('#ffff00')
  target.webContents.invalidate()
  target.setPosition(220, 180)
  await wait(950)
  if (!(await js(nativePixel(400, 350) + '[1]<100')))
    throw Error('Preview did not pause')
  pausePreview(false)
  await until(nativePixel(400, 350) + '[1]>200')
  await click('shield')
  await until('document.body.innerText.includes("Review window")')
  await js('document.querySelector(".empty button").click()')
  await until('document.body.innerText.includes("Resume output")')
  await target.webContents.executeJavaScript(
    'document.body.style.background="lime"',
  )
  target.setBackgroundColor('#00ff00')
  target.webContents.invalidate()
  target.setPosition(200, 150)
  await until(
    'document.querySelector("canvas").getContext("2d").getImageData(800,700,1,1).data[1]>200',
  )
  await until(black(640, 360) + '&&' + nativePixel(400, 350) + '[1]>200')
  await wait(1050)
  await js('document.querySelector(".review button").click()')
  await js('delete document.querySelector("canvas").getContext("2d").drawImage')
  await wait(1000)
  target.setSize(520, 360)
  // The area may be in the wrong place now, so the video stays dark.
  await until('document.body.innerText.includes("new size")')
  await wait(400)
  await click('record')
  await until('document.body.innerText.includes("Recording saved")')
  const metadata = spawnSync(ffmpeg, ['-hide_banner', '-i', file], {
    encoding: 'utf8',
    windowsHide: true,
  }).stderr
  const stream = metadata.split('\n').find((line) => line.includes('Video:'))
  console.log(stream)
  if (!stream?.includes('1920x1080') || !stream.includes('60 fps'))
    throw Error('Incorrect saved video format')
  const nativeUrl =
    'data:video/mp4;base64,' + fs.readFileSync(file).toString('base64')
  const stages = await decode(`(async()=>{
    const v=document.createElement('video')
    v.src='${nativeUrl}';v.muted=true
    const c=document.createElement('canvas');c.width=1280;c.height=720
    const g=c.getContext('2d',{willReadFrequently:true})
    const seen=[]
    await v.play()
    for(let i=0;i<350&&!v.ended;i++){
      g.drawImage(v,0,0,1280,720)
      if(v.videoWidth!==1920||v.videoHeight!==1080)throw Error('Output size changed')
      if(g.getImageData(500,270,1,1).data[2]>210)throw Error('Preview tile in recording')
      const [r,green]=g.getImageData(400,350,1,1).data
      const state=green>185?(r>175?'yellow':'green'):r>160?'pink':'cover'
      if(state!=='cover'&&Math.max(...g.getImageData(640,360,1,1).data.slice(0,3))>32)throw Error('Missing native source mask')
      if(seen.at(-1)!==state)seen.push(state)
      await new Promise(resolve=>setTimeout(resolve,35))
    }
    return seen
  })()`)
  console.log(
    'Protected GPU output, preview isolation, private review, resume and resize',
    stages,
  )
  if (stages[0] === 'cover') stages.shift()
  if (stages.at(-1) === 'cover') stages.pop()
  if (stages.join(',') !== 'pink,yellow,cover,green')
    throw Error('Unexpected capture sequence')
  fs.unlinkSync(file)
  await target.webContents.executeJavaScript(
    'document.body.style.background="rgb(200,40,130)"',
  )
  target.setBackgroundColor('#c82882')
  await pickTarget()
  // Check repeated imports beyond the three-slot pool and minimize independently.
  for (let i = 0; i < 8; i++) {
    const green = i % 2 === 0
    const color = green ? '#00ff00' : '#c82882'
    await target.webContents.executeJavaScript(
      'document.body.style.background="' + color + '"',
    )
    target.setBackgroundColor(color)
    target.webContents.invalidate()
    target.setPosition(200 + i, 150)
    await until(
      'document.querySelector("canvas").getContext("2d").getImageData(800,700,1,1).data[' +
        (green ? 1 : 0) +
        ']>170',
    )
  }
  target.minimize()
  await until('document.body.innerText.includes("window is minimized")')
  console.log('Texture reuse and minimization passed')
  target.restore()
  await wait(600)
  await pickTarget()
  // A closed window ends the recording. It must not go on in the dark.
  await record('record')
  await wait(500)
  target.destroy()
  await until(
    'document.querySelector(".source").innerText.includes("Choose a window")',
  )
  await until(
    'document.body.innerText.includes("The recording stopped and was saved")',
  )
  fs.unlinkSync(file)
  console.log('Synthetic window capture and loss passed')
  for (const [name, part] of Object.entries(parts)) {
    if (name === 'pictures') continue
    await part()
    await configure(720, 30)
  }
  const portrait = await createTarget(360, 580)
  await pickTarget()
  await configure(720, 30)
  await until('!document.querySelector("#record").disabled')
  await click('record')
  await until('document.body.innerText.includes("Stop recording")')
  await wait(850)
  // Exceed the native deadline but stay below Electron’s 1s preview disconnect.
  await js(
    '(()=>{const end=performance.now()+850;while(performance.now()<end){} })()',
  )
  // The output covers itself, then continues without help.
  await until('document.body.innerText.includes("Resuming")')
  await until(
    '!document.querySelector(".empty")&&!document.body.innerText.includes("Resuming")',
  )
  await wait(1000)
  process.kill(guard.pid)
  await until('document.body.innerText.includes("Guard offline")')
  await wait(1100)
  await click('record')
  await until('document.body.innerText.includes("Recording saved")')
  await until('document.querySelector("#record").disabled')
  portrait.destroy()
  const clip =
    'data:video/mp4;base64,' + fs.readFileSync(file).toString('base64')
  const { states, coveredSeconds } = await decode(`(async()=>{
    const v=document.createElement('video')
    v.src='${clip}';v.muted=true
    const g=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
    const states=[]
    let firstCover=-1,resumed=-1
    await v.play()
    for(let i=0;i<350&&!v.ended;i++){
      g.drawImage(v,510,260,1,1,0,0,1,1)
      const state=g.getImageData(0,0,1,1).data[0]>160?'video':'cover'
      if(states.at(-1)!==state){
        if(state==='cover'&&states.at(-1)==='video'&&firstCover<0)firstCover=v.currentTime
        if(state==='video'&&firstCover>=0&&resumed<0)resumed=v.currentTime
        states.push(state)
      }
      await new Promise(resolve=>setTimeout(resolve,35))
    }
    // An 850 ms freeze minus the 250 ms deadline must stay dark.
    if(resumed-firstCover<0.6)throw Error('Cover did not continue during renderer freeze: '+(resumed-firstCover))
    return {states,coveredSeconds:resumed-firstCover}
  })()`)
  console.log(
    'Portrait GPU output / interface stall / unassisted resume / process loss',
    states,
    coveredSeconds,
  )
  if (states[0] === 'cover') states.shift()
  if (states.join(',') !== 'video,cover,video,cover')
    throw Error('Incorrect native recovery sequence')
  fs.unlinkSync(file)
  console.log('Smoke test passed')
  app.quit()
}
