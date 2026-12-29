/** Resizing, minimizing, pausing and trimming, checked in the saved files. */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

export function createFlowTests(tools) {
  const { js, until, click, record, configure, createTarget, pickTarget } =
    tools
  const { drawNative, ffmpeg, file, screenshot, playTone } = tools

  const run = (...args) =>
    spawnSync(ffmpeg, args, { windowsHide: true, maxBuffer: 1 << 30 })
  function lengthOf(video) {
    const text = run('-i', video).stderr.toString()
    const [, minutes, seconds] = /Duration: \d+:(\d+):([\d.]+)/.exec(text)
    return Number(minutes) * 60 + Number(seconds)
  }
  /** The color of one spot in every frame, and for how many frames. */
  function colors(video, x = 0.5, y = 0.8) {
    const { stdout } = run(
      ...['-v', 'error', '-i', video, '-vf'],
      `crop=8:8:iw*${x}:ih*${y},scale=1:1:flags=area`,
      ...['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    )
    const seen = []
    for (let i = 0; i < stdout.length; i += 3) {
      const [red, green, blue] = stdout.subarray(i, i + 3)
      const now =
        red > 150 && green < 100
          ? 'pink'
          : green > 150 && red < 100
            ? 'green'
            : blue > 150 && red < 100
              ? 'blue'
              : red < 60 && green < 60
                ? 'cover'
                : `other(${red},${green},${blue})`
      if (seen.at(-1)?.name === now) seen.at(-1).frames++
      else seen.push({ name: now, frames: 1 })
    }
    return seen
  }
  const names = (list) => list.map(({ name }) => name).join()
  async function paint(window, color) {
    window.setBackgroundColor(color)
    await window.webContents.executeJavaScript(
      `document.body.style.background="${color}";0`,
    )
  }
  async function stop() {
    await click('record')
    await until('document.body.innerText.includes("Recording saved")')
  }
  /** As a hand does it: many small steps. */
  async function drag(window, width, height) {
    const [fromWidth, fromHeight] = window.getSize()
    for (let i = 1; i <= 12; i++) {
      window.setSize(
        Math.round(fromWidth + ((width - fromWidth) * i) / 12),
        Math.round(fromHeight + ((height - fromHeight) * i) / 12),
      )
      await wait(25)
    }
  }

  async function verifyResize() {
    const window = await createTarget(700, 500)
    await pickTarget()
    await configure('original', 60, 'window')
    await record('record')
    await wait(1000)
    await drag(window, 960, 640)
    await wait(1200)
    window.minimize()
    await until('document.body.innerText.includes("window is minimized")')
    await wait(700)
    window.restore()
    await until('!document.body.innerText.includes("window is minimized")')
    await wait(1200)
    await drag(window, 560, 420)
    await wait(1200)
    await stop()
    const seen = colors(file)
    fs.unlinkSync(file)
    console.log('Resize', JSON.stringify(seen))
    if (names(seen) !== 'cover,pink,cover,pink,cover,pink,cover,pink')
      throw Error('The recording did not go on after a resize')
    // Dragging takes 0.3 s, and a new size is accepted 0.15 s later.
    if (seen[2].frames > 75 || seen[6].frames > 75)
      throw Error('The video stayed dark for too long')

    // Areas drawn by hand need a look first. Nothing may be shown until then.
    await drawNative(0.4, 0.6, 1)
    await record('record')
    await wait(900)
    await drag(window, 900, 600)
    await paint(window, '#00ff00')
    await until('document.body.innerText.includes("new size")')
    await wait(900)
    await js('document.querySelector(".empty button").click()')
    await until('document.querySelector(".review button")')
    await wait(500)
    await paint(window, '#0000ff')
    await wait(500)
    await js('document.querySelector(".review button").click()')
    await wait(900)
    await stop()
    const outside = colors(file, 0.5, 0.85)
    const inside = colors(file, 0.5, 0.5)
    fs.unlinkSync(file)
    window.destroy()
    console.log('Resize with an area', names(outside), '/', names(inside))
    if (names(outside) !== 'cover,pink,cover,blue' || names(inside) !== 'cover')
      throw Error('A resized window was shown without a review')
  }

  /** Private text is red, everything else black. The page changes its size. */
  async function verifyResizedText() {
    const window = await createTarget(760, 560)
    await window.webContents.executeJavaScript(`(()=>{
      document.body.style.cssText='margin:0;background:#fff;color:#111;font:15px Segoe UI'
      document.body.innerHTML='<main style="will-change:transform">'+Array.from({length:30},(_,i)=>
        '<p style="margin:9px 20px">Meeting '+i+' moved to Tuesday with everyone '+
        (i%3?'':'<b style="font-weight:400;color:#e00000">maria.lopez'+i+'@example.com</b>')+'</p>').join('')+'</main>'
      return 0
    })()`)
    await pickTarget(false)
    await until('document.body.innerText.includes("Private text found")')
    await configure('original', 60, 'window')
    await record('record')
    await wait(700)
    for (const [width, height] of [
      [1000, 700],
      [620, 480],
      [900, 640],
    ]) {
      await drag(window, width, height)
      await wait(800)
    }
    await stop()
    window.destroy()
    const text = run('-i', file).stderr.toString()
    const [, width, height] = /Video:.* (\d+)x(\d+)/.exec(text).map(Number)
    const plane = (name) =>
      run(
        ...['-v', 'error', '-i', file, '-vf', `extractplanes=${name}`],
        ...['-f', 'rawvideo', '-'],
      ).stdout
    const chroma = plane('v')
    const luma = plane('y')
    const size = (width / 2) * (height / 2)
    const leaks = []
    let shown = 0
    for (let n = 0; (n + 1) * size <= chroma.length; n++) {
      let red = 0
      let dark = 0
      for (let i = 0; i < size; i++) red += chroma[n * size + i] > 150
      let white = 0
      for (let i = 60 * width; i < 4 * size; i += 5) {
        const value = luma[n * 4 * size + i]
        dark += value > 30 && value < 120
        white += value > 220
      }
      if (red > 3) leaks.push(`${n}:${red}`)
      shown += dark > 100 && white > 1000
    }
    const frames = chroma.length / size
    fs.unlinkSync(file)
    console.log('Private text while resizing', {
      frames,
      shown,
      leaks: leaks.length,
    })
    if (leaks.length)
      throw Error('Private text was visible: ' + leaks.slice(0, 9))
    if (shown < frames * 0.5) throw Error('Ordinary text is missing')
  }

  async function verifyPauseAndTrim() {
    const window = await createTarget(700, 500)
    await playTone(window)
    await pickTarget()
    await configure('original', 60, 'window')
    await click('video-audio')
    await record('record')
    await wait(1500)
    await click('pause')
    await until('document.body.innerText.includes("Paused")')
    // What happens during a pause must not be in the file.
    await paint(window, '#00ff00')
    await wait(1500)
    await screenshot('paused')
    await paint(window, '#0000ff')
    await wait(300)
    await click('pause')
    await until('!document.body.innerText.includes("Paused")')
    await wait(1500)
    await stop()
    await click('video-audio')
    window.destroy()
    const seen = colors(file)
    const length = lengthOf(file)
    console.log('Pause', JSON.stringify(seen), length)
    if (names(seen) !== 'cover,pink,blue')
      throw Error('The pause is visible in the file')
    if (length > 5 || length < 2.8) throw Error('The pause was recorded')

    await click('trim')
    await until('document.querySelector("#trim-from")?.max>1')
    // Cut away everything before the page became blue.
    const from = (seen[0].frames + seen[1].frames + 12) / 60
    const to = length - 0.3
    const slide = (id, value) =>
      js(`(()=>{
        const input=document.getElementById("${id}")
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"${value}")
        input.dispatchEvent(new Event("input",{bubbles:true}))
      })()`)
    await slide('trim-from', from)
    await slide('trim-to', to)
    await wait(500)
    const picture = await js(`(()=>{
      const video=document.querySelector(".trimmer video")
      return [video.videoWidth,video.currentTime]
    })()`)
    await screenshot('trim')
    await click('trim-save')
    await until('document.body.innerText.includes("Trimmed copy saved")')
    const copy = file.replace('.mp4', ' (trimmed).mp4')
    const cut = colors(copy)
    const rest = lengthOf(copy)
    const sound = run('-i', copy, '-af', 'volumedetect', '-f', 'null', '-')
    const [, volume] = /max_volume: (-?[\d.]+) dB/.exec(sound.stderr) ?? []
    console.log('Trim', { picture, cut: names(cut), rest, volume })
    if (!picture[0] || Math.abs(picture[1] - to) > 0.1)
      throw Error('The trim preview does not play')
    if (names(cut) !== 'blue') throw Error('Something before the cut was kept')
    if (Math.abs(rest - (to - from)) > 0.15) throw Error('Wrong length')
    if (!(Number(volume) > -40)) throw Error('The sound is missing')
    if (Math.abs(lengthOf(file) - length) > 0.01)
      throw Error('The original was changed')
    fs.unlinkSync(file)
    fs.unlinkSync(copy)
    if (fs.readdirSync(path.dirname(file)).some((one) => /trimmed/.test(one)))
      throw Error('A file was left behind')
  }
  return { verifyResize, verifyResizedText, verifyPauseAndTrim }
}
