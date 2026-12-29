const { contextBridge, ipcRenderer: ipc } = require('electron')
const { sharedTexture } = require('electron')
let activeId = 0
let version = 0
let first
function cancel() {
  activeId = 0
  version = 0
  if (first) {
    first(false)
    first = null
  }
  const surface = document.getElementById('wgc')?.content.firstElementChild
  if (surface) surface.width = 0
}
sharedTexture.setSharedTextureReceiver(
  async ({ importedSharedTexture: texture }, id, revision) => {
    let frame
    try {
      if (id !== activeId || revision !== version) return
      frame = texture.getVideoFrame()
      const canvas = document.getElementById('wgc')?.content.firstElementChild
      if (
        canvas.width !== frame.codedWidth ||
        canvas.height !== frame.codedHeight
      ) {
        canvas.width = frame.codedWidth
        canvas.height = frame.codedHeight
      }
      canvas.getContext('2d', { alpha: false }).drawImage(frame, 0, 0)
      if (first) {
        first(true)
        first = null
      }
    } catch {
      loss(id)
    } finally {
      frame?.close()
      texture.release()
    }
  },
)

let serial = 0,
  notifyLoss
function loss(id) {
  if (id !== activeId) return
  cancel()
  ipc.invoke('disconnect')
  notifyLoss?.()
}
ipc.on('capture-lost', (_, id) => loss(id))
contextBridge.exposeInMainWorld('shield', {
  windows: () => ipc.invoke('windows'),
  onLoss(fn) {
    notifyLoss = fn
    return () => {
      notifyLoss = null
    }
  },
  disconnect() {
    cancel()
    return ipc.invoke('disconnect')
  },
  select(index) {
    cancel()
    const id = (activeId = ++serial)
    return new Promise((resolve) => {
      first = resolve
      ipc
        .invoke('select', index, id)
        .then((ok) => {
          if (!ok) loss(id)
        })
        .catch(() => loss(id))
    })
  },
  setMasks(masks) {
    if (!activeId || first) return Promise.resolve(false)
    const id = activeId
    const revision = ++version
    const canvas = document.getElementById('wgc').content.firstElementChild
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    return new Promise((resolve) => {
      const timer = setTimeout(() => loss(id), 2500)
      first = (ok) => {
        clearTimeout(timer)
        resolve(ok)
      }
      ipc
        .invoke('masks', id, revision, masks)
        .then((ok) => {
          if (!ok) loss(id)
        })
        .catch(() => loss(id))
    })
  },
  begin: (native, settings) => ipc.invoke('begin', native, settings),
  pulse: (session) => ipc.invoke('pulse', session),
  write: (data) => ipc.invoke('write', data),
  finish: () => ipc.invoke('finish'),
  status: () => ipc.invoke('status'),
  cover: () => {
    return ipc.invoke('cover')
  },
  preview: (demo) => ipc.invoke('preview', demo),
  arm: (id) => ipc.invoke('arm', id),
  frame: (id, seq) => ipc.invoke('frame', id, seq),
  onCover(fn) {
    const listener = (_, reason, session) => {
      fn(reason, session)
    }
    ipc.on('cover', listener)
    return () => ipc.removeListener('cover', listener)
  },
})
