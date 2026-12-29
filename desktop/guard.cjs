const { spawn } = require('node:child_process')
const path = require('node:path')
const { createInterface } = require('node:readline')

module.exports = function launch(onFault) {
  const child = spawn(
    path.join(__dirname, '../build/VopiShieldGuard.exe'),
    [],
    {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    },
  )
  let dead = false,
    ready = false,
    shortcut = false
  const queue = []
  function fail() {
    if (dead) return
    dead = true
    child.kill()
    for (const entry of queue.splice(0)) entry.finish(null)
    onFault('offline')
  }
  child.on('error', fail)
  child.once('exit', fail)
  child.stdin.on('error', fail)
  child.stdout.on('error', fail)
  const lines = createInterface({ input: child.stdout })
  lines.on('line', (line) => {
    if (dead) return
    const match = /^(!?[A-Za-z]+) (\d+)$/.exec(line)
    if (!match) return fail()
    const [, type, value] = match
    if (type === 'READY' && !ready) {
      ready = true
      shortcut = value === '1'
      return
    }
    if (['!shortcut', '!timeout', '!window'].includes(type)) {
      onFault(type.slice(1), Number(value))
      return
    }
    const next = queue.shift()
    if (!next) return fail()
    next.finish({ type, value: Number(value) })
  })
  function request(command) {
    if (dead) return Promise.resolve(null)
    if (queue.length >= 8) {
      fail()
      return Promise.resolve(null)
    }
    return new Promise((resolve) => {
      const timer = setTimeout(fail, ready ? 750 : 5000)
      queue.push({
        finish(reply) {
          clearTimeout(timer)
          resolve(reply)
        },
      })
      child.stdin.write(command + '\n')
    })
  }
  return {
    pid: child.pid,
    request,
    close: fail,
    get status() {
      return { online: ready && !dead, shortcut: shortcut && !dead }
    },
  }
}
