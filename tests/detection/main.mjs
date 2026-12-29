/**
 * Measures how well private text is found: npm run score [pages] [seed].
 * Draws made-up pages, runs the real detector on them and compares it with
 * what is really there. Nothing appears on the screen and nothing is kept.
 */
import { Buffer } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app, BrowserWindow } from 'electron'
import { CHOSEN, makePage } from './pages.mjs'
import { formatReport, score } from './score.mjs'

const WIDTH = 1200
const HEIGHT = 900
const [pages = 120, seed = 1] = process.argv
  .slice(2)
  .filter((one) => /^\d+$/.test(one))
  .map(Number)

app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.disableHardwareAcceleration()
// The profile is in use until the end, so each run clears up older ones.
const prefix = 'vopi-pages-'
for (const name of fs.readdirSync(os.tmpdir())) {
  const old = path.join(os.tmpdir(), name)
  if (
    name.startsWith(prefix) &&
    Date.now() - fs.statSync(old).mtimeMs > 600_000
  )
    fs.rmSync(old, { recursive: true, force: true })
}
const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
app.setPath('userData', path.join(directory, 'profile'))

/** Every private text and every ordinary word, with its place. */
const MEASURE = `(async()=>{
  await document.fonts.ready
  const items=[]
  const add=(range,kind,name,text)=>{
    for(const {left,top,right,bottom} of range.getClientRects())
      if(right-left>2&&top>=0&&bottom<=innerHeight&&left>=0&&right<=innerWidth)
        items.push({kind,name,text,box:[left,top,right,bottom]})
  }
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT)
  for(let node;(node=walker.nextNode());){
    const holder=node.parentElement.closest('[data-secret],[data-decoy]')
    const range=document.createRange()
    if(holder){
      range.selectNodeContents(node)
      const {secret,decoy}=holder.dataset
      add(range,secret?'secret':'harmless',secret??decoy,node.data)
      continue
    }
    for(const {0:word,index} of node.data.matchAll(/\\S+/g)){
      range.setStart(node,index);range.setEnd(node,index+word.length)
      add(range,'harmless','ordinary text',word)
    }
  }
  return items
})()`

/** The page as it is drawn once everything has settled. */
async function paint(contents) {
  let latest
  const keep = (_event, _dirty, image) => (latest = image)
  contents.on('paint', keep)
  try {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    await wait(60)
    latest = undefined
    contents.invalidate()
    for (let i = 0; i < 100 && !latest; i++) await wait(20)
    if (!latest) throw Error('The page was not drawn')
    return latest
  } finally {
    contents.off('paint', keep)
  }
}

/** The same weights as grayPixel in native/capture/output.hpp. */
function toGray(image) {
  const { width, height } = image.getSize()
  if (width !== WIDTH || height !== HEIGHT) throw Error('Wrong picture size')
  const bitmap = image.toBitmap()
  const gray = Buffer.alloc(width * height)
  for (let i = 0; i < gray.length; i++)
    gray[i] = Math.round(
      bitmap[4 * i] * 0.114 +
        bitmap[4 * i + 1] * 0.587 +
        bitmap[4 * i + 2] * 0.299,
    )
  return gray
}

async function run() {
  await app.whenReady()
  const file = path.join(directory, 'pages.gray')
  const html = path.join(directory, 'page.html')
  const window = new BrowserWindow({
    show: false,
    width: WIDTH,
    height: HEIGHT,
    useContentSize: true,
    webPreferences: { offscreen: true },
  })
  try {
    const truth = []
    for (let i = 0; i < pages; i++) {
      const { html: source, ...about } = makePage(seed, i)
      fs.writeFileSync(html, source)
      await window.loadFile(html)
      const items = await window.webContents.executeJavaScript(MEASURE)
      const image = await paint(window.webContents)
      fs.appendFileSync(file, toGray(image))
      if (process.env.VOPI_KEEP)
        fs.writeFileSync(
          path.join(process.env.VOPI_KEEP, `${seed}-${i}.png`),
          image.toPNG(),
        )
      truth.push({ ...about, items })
    }
    // Another build, to compare two versions on the same pages.
    const tool =
      process.env.VOPI_TOOL ??
      path.join(import.meta.dirname, '../../build/DetectionScore.exe')
    const { status, stdout, stderr, error } = spawnSync(
      tool,
      [file, WIDTH, HEIGHT, ...CHOSEN].map(String),
      { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28 },
    )
    if (status !== 0)
      throw error ?? Error(`The detector failed: ${status} ${stderr}`)
    const boxes = truth.map(() => [])
    for (const line of stdout.trim().split(/\r?\n/)) {
      const [page, ...box] = line.split(' ').map(Number)
      boxes[page]?.push(box)
    }
    const result = score(truth, boxes)
    console.log(formatReport(result, { pages, seed }))
    if (process.env.VOPI_DETAILS)
      fs.writeFileSync(
        process.env.VOPI_DETAILS,
        JSON.stringify(result.problems, null, 1),
      )
  } finally {
    window.destroy()
    for (const name of [file, html]) fs.rmSync(name, { force: true })
  }
}

run().then(
  () => app.exit(0),
  (error) => {
    console.error(error)
    app.exit(1)
  },
)
