const { spawn } = require('node:child_process')
const path = require('node:path')
const { createInterface } = require('node:readline')
const ffmpeg = require('ffmpeg-static')

// The native clock requests frames. JS only routes permission and texture names.
// A slot remains leased until the independent D3D11 device finishes its private copy.
module.exports = function recorder(file, request, onFault, codec, args) {
  const child = spawn(
    path.join(__dirname, '../build/VopiRecorder.exe'),
    [ffmpeg, file, codec, ...args],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
  )
  let online = false,
    stopping = false,
    session = 0,
    done = false,
    finishReady,
    finishClosed
  const ready = new Promise((resolve) => {
    finishReady = resolve
  })
  const closed = new Promise((resolve) => {
    finishClosed = resolve
  })
  const startup = setTimeout(() => child.kill(), 10000)
  const leases = new Map()
  function send(line) {
    if (!child.stdin.destroyed && child.stdin.writable)
      child.stdin.write(line + '\n')
  }
  function cover() {
    session = 0
    send('C')
  }
  function fault(id) {
    if (session !== id || stopping) return
    cover()
    onFault('timeout', id)
  }
  async function frame(id, seq) {
    if (!session || session !== id || stopping) return
    const slot = await request(id, seq)
    if (!slot) return fault(id)
    if (session !== id || stopping) {
      slot.release()
      return
    }
    leases.set(id + '/' + seq, slot)
    send('V ' + id + ' ' + seq + ' ' + slot.name)
  }
  child.stdin.on('error', () => child.kill())
  child.on('error', () => finishReady(false))
  child.on('close', (code) => {
    clearTimeout(startup)
    finishReady(false)
    for (const slot of leases.values()) slot.release()
    leases.clear()
    if (online && !stopping) onFault('recorder', session)
    online = false
    finishClosed(code === 0 && done)
  })
  createInterface({ input: child.stdout }).on('line', (line) => {
    const [type, a, b] = line.split(' ')
    const id = Number(a),
      seq = Number(b)
    if (type === 'READY') {
      clearTimeout(startup)
      online = true
      finishReady(true)
    } else if (type === 'REQUEST') frame(id, seq).catch(() => fault(id))
    else if (type === 'RELEASE') {
      const key = id + '/' + seq
      leases.get(key)?.release()
      leases.delete(key)
    } else if (type === 'FAULT') fault(id)
    else if (type === 'DONE') done = true
    else if (type === 'ERROR') console.error('Recorder error', id)
  })
  return {
    ready,
    cover,
    arm(id) {
      if (!online || stopping) return false
      session = id
      send('A ' + id)
      return true
    },
    pulse(id) {
      if (id === session && online && !stopping) send('H ' + id)
    },
    async stop() {
      stopping = true
      session = 0
      send('S')
      const timeout = setTimeout(() => child.kill(), 12500)
      const ok = await closed
      clearTimeout(timeout)
      return ok
    },
  }
}
