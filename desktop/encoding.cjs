const { execFile } = require('node:child_process')
const path = require('node:path')
const ffmpeg = require('ffmpeg-static')
const binary = path.join(__dirname, '../build/VopiRecorder.exe')
const names = {
  amf_gpu: 'AMD AMF · GPU direct',
  nvenc: 'NVIDIA NVENC',
  amf: 'AMD AMF',
  qsv: 'Intel Quick Sync',
  x264: 'CPU · H.264',
  vp8: 'CPU · VP8',
}

const options = require('../video-settings.json')

function videoArgs(settings) {
  return ['height', 'fps', 'mbps'].map((key) => {
    if (!options[key].includes(settings?.[key]))
      throw Error('Invalid video settings')
    return String(settings[key])
  })
}

function probe(codec, args) {
  return new Promise((resolve) => {
    execFile(
      binary,
      [ffmpeg, '--probe', codec, ...args],
      { timeout: 3500, windowsHide: true },
      (error) => resolve(!error),
    )
  })
}

async function selectEncoder(dest, check = probe, args = []) {
  if (/\.webm$/i.test(dest)) return 'vp8'
  if (!/\.mp4$/i.test(dest)) throw Error('Unsupported recording format')
  for (const codec of ['amf_gpu', 'nvenc', 'amf', 'qsv', 'x264']) {
    if (await check(codec, args)) return codec
  }
  throw Error('No H.264 encoder available')
}

module.exports = { names, selectEncoder, videoArgs }
