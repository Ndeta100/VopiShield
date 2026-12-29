'use client'
import { useEffect, useRef, useState } from 'react'
import {
  Shield,
  ShieldCheck,
  Monitor,
  SquareDashed,
  Trash2,
  Video,
  LockKeyhole,
  Plus,
  ChevronRight,
  Keyboard,
  Square,
  Play,
  X,
  Eye,
  ArrowUpRight,
} from 'lucide-react'
import options from '../video-settings.json'

import { paint, practice, cover, box } from './frames.mjs'

export default function Home() {
  const [settings, setSettings] = useState({ height: 720, fps: 30, mbps: 4 })
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('video-settings'))
      if (
        Object.keys(options).every((key) => options[key].includes(saved?.[key]))
      )
        setSettings(saved)
    } catch {
      /* Storage is optional. */
    }
  }, [])
  function updateVideo(key, value) {
    if (busy || !options[key].includes(value)) return
    const next = { ...settings, [key]: value }
    setSettings(next)
    try {
      localStorage.setItem('video-settings', JSON.stringify(next))
    } catch {
      /* Keep session settings. */
    }
  }
  const preview = useRef(),
    dialog = useRef()
  const ref = useRef({ masks: [], mode: 'idle', epoch: 0 })
  const s = ref.current
  const [mode, setMode] = useState('idle'),
    [name, setName] = useState(''),
    [masks, setMasks] = useState([])
  const [draw, setDraw] = useState(false),
    [windows, setWindows] = useState(null),
    [notice, say] = useState('')
  const [applying, setApplying] = useState(false)
  const [online, setOnline] = useState(false)
  const [shortcut, setShortcut] = useState(false),
    [record, setRecord] = useState(''),
    [time, setTime] = useState(0)
  const warming = record === 'warming',
    recording = record === 'recording' || warming,
    busy = !!record,
    ready = mode === 'preview'
  function change(m) {
    s.mode = m
    setMode(m)
  }
  function invalidate() {
    s.epoch++
    if (s.session) s.retired = s.session
    s.session = null
    s.armed = false
    s.inflight = null
    clearTimeout(s.deadline)
    clearInterval(s.pulse)
    window.shield.cover().catch(() => {})
  }
  async function prepare() {
    const epoch = s.epoch
    const id = await window.shield.preview(!s.native)
    if (s.epoch !== epoch) return false
    if (!id) {
      lost()
      return false
    }
    s.session = id
    return true
  }
  async function arm() {
    const epoch = s.epoch
    if (!s.session && !(await prepare())) return false
    const ok = await window.shield.arm(s.session)
    if (epoch !== s.epoch) return false
    if (!ok) {
      hide('Approval failed. Review the source again.')
      return false
    }
    s.sequence = 0
    s.armed = true
    if (s.native) {
      clearInterval(s.pulse)
      s.pulse = setInterval(
        () => window.shield.pulse(s.session).catch(() => hide()),
        50,
      )
    }
    return true
  }
  async function review() {
    if (!(await prepare())) return
    say('')
    change(s.recorder ? 'review' : 'preview')
    render()
  }
  async function resume() {
    if (s.resuming) return
    s.resuming = true
    try {
      if (s.recorder && !(await arm())) return
      say('')
      change('preview')
      render()
    } finally {
      s.resuming = false
    }
  }
  function reset() {
    invalidate()
    clearInterval(s.tick)
    window.shield.disconnect()
    s.edit = null
    setApplying(false)
    s.native = false
    s.source = null
    s.drag = null
    s.masks = []
    setMasks([])
    setDraw(false)
    setName('')
    change('idle')
  }
  function hide(reason = 'Shield on. Review the window before resuming.') {
    invalidate()
    s.drag = null
    setDraw(false)
    cover(s.output.getContext('2d'))
    cover(preview.current.getContext('2d'))
    if (s.source) change('covered')
    else {
      reset()
    }
    say(reason)
  }
  function lost() {
    hide('Window changed or stopped. Select it again and check your masks.')
    reset()
  }
  // The practice slide is the only source recorded from a canvas.
  function publishDemo() {
    if (!s.armed || s.inflight) return
    const epoch = s.epoch
    const seq = ++s.sequence
    const at = performance.now()
    const ticket = { epoch, seq }
    s.inflight = ticket
    s.pending.getContext('2d').drawImage(preview.current, 0, 0)
    const timeout = () =>
      hide('Guard response delayed. Review the window to resume.')
    s.deadline = setTimeout(timeout, 250)
    window.shield
      .frame(s.session, seq)
      .then((ok) => {
        if (s.inflight !== ticket || epoch !== s.epoch) return
        clearTimeout(s.deadline)
        s.inflight = null
        if (!ok || performance.now() - at >= 250) return timeout()
        if (
          s.mode === 'preview' &&
          s.armed &&
          s.recorder?.state === 'recording'
        )
          s.output.getContext('2d').drawImage(s.pending, 0, 0)
      })
      .catch(() => {
        if (epoch === s.epoch) timeout()
      })
  }
  function render() {
    const a = s.source
    if (s.edit || !a || !['preview', 'review'].includes(s.mode)) return
    if (s.native && (a.width !== s.w || a.height !== s.h)) return lost()
    try {
      const ctx = preview.current.getContext('2d')
      paint(ctx, a, s.masks)
      if (
        !s.native &&
        s.mode === 'preview' &&
        s.recorder?.state === 'recording'
      )
        publishDemo()
      if (s.drag) {
        const { x, y, w, h } = box(s.drag, s.end)
        ctx.strokeStyle = '#00db99'
        ctx.lineWidth = 4
        ctx.strokeRect(x, y, w, h)
      }
    } catch {
      lost()
    }
  }
  useEffect(() => {
    // Keep the native texture receiver in an inert fragment, outside the rendered DOM.
    const input = document.createElement('canvas')
    input.width = input.height = 0
    document.getElementById('wgc').content.replaceChildren(input)
    s.output = document.createElement('canvas')
    s.output.width = 1280
    s.output.height = 720
    cover(s.output.getContext('2d'))
    s.pending = s.output.cloneNode()
    window.shield.status().then((status) => {
      setShortcut(status.shortcut)
      setOnline(status.online)
    })
    const offLoss = window.shield.onLoss(() => {
      if (s.mode !== 'loading') lost()
    })
    const off = window.shield.onCover((reason, session) => {
      // Window and timeout events may race the track ending and a new preview.
      if (
        (reason === 'window' || reason === 'timeout') &&
        session <= (s.retired || 0)
      )
        return
      if (reason === 'recorder') {
        hide('Native recorder stopped. The file may be incomplete.')
        stop()
      } else if (reason === 'offline') {
        setOnline(false)
        setShortcut(false)
        hide('Native guard offline. Stop the recording and restart VopiShield.')
      } else if (reason === 'window') lost()
      else if (reason === 'timeout')
        hide('Frame timeout. Review the window before resuming.')
      else hide()
    })
    return () => {
      offLoss()
      off()
      reset()
    }
  }, [])
  async function pick() {
    say('')
    setWindows(null)
    dialog.current.showModal()
    try {
      setWindows(await window.shield.windows())
    } catch {
      dialog.current.close()
      say('Cannot list windows. Check Windows capture permissions.')
    }
  }
  async function load(index) {
    dialog.current.close()
    reset()
    say('')
    change('loading')
    const epoch = s.epoch
    let a
    try {
      if (index === undefined) a = practice()
      else {
        const ok = await window.shield.select(index)
        if (epoch !== s.epoch) return
        if (!ok) throw Error()
        a = document.getElementById('wgc').content.firstElementChild
        if (!a.width || !a.height) throw Error()
      }
      s.native = index !== undefined
      s.source = a
      s.w = a.width
      s.h = a.height
      if (!(await prepare())) return
      setName(index === undefined ? 'Practice slide' : windows[index])
      change('preview')
      render()
      s.tick = setInterval(render, 1000 / 30)
    } catch {
      if (epoch !== s.epoch) return
      reset()
      say(
        'Windows capture unavailable. Restore the window and select it again.',
      )
    }
  }
  function point(e) {
    const r = e.currentTarget.getBoundingClientRect()
    // Rounded corners clip a pointer starting at the exact edge.
    function coordinate(distance, length, extent) {
      if (distance <= 6) return 0
      if (distance >= length - 6) return extent
      return (distance * extent) / length
    }
    return {
      x: coordinate(e.clientX - r.left, r.width, 1280),
      y: coordinate(e.clientY - r.top, r.height, 720),
    }
  }
  async function update(list) {
    if (s.edit || s.recorder || s.mode !== 'preview') return
    s.drag = null
    setDraw(false)
    if (s.native) {
      const edit = {}
      s.edit = edit
      setApplying(true)
      cover(preview.current.getContext('2d'))
      const ok = await window.shield.setMasks(list).catch(() => false)
      if (s.edit !== edit) return
      s.edit = null
      setApplying(false)
      if (!ok) {
        lost()
        say('GPU mask update failed. Select the window again.')
        return
      }
    }
    s.masks = list
    setMasks(list)
    render()
  }
  async function stop() {
    if (s.recorder?.native) {
      if (s.recorder.saving) return
      s.recorder.saving = true
      invalidate()
      clearInterval(s.clock)
      setRecord('saving')
      const ok = await window.shield.finish().catch(() => false)
      s.recorder = null
      setRecord('')
      setTime(0)
      say(
        ok
          ? 'Recording saved to your chosen file.'
          : 'Recording interrupted. The file may be incomplete.',
      )
      return
    }
    if (s.recorder?.state === 'recording') {
      invalidate()
      setRecord('saving')
      s.recorder.stop()
      clearInterval(s.clock)
    }
  }
  async function start() {
    if (s.edit || s.mode !== 'preview' || busy || draw) return
    say('')
    setRecord('starting')
    let open = false,
      stream
    const epoch = s.epoch
    try {
      open = await window.shield.begin(s.native, settings)
      if (!open) {
        setRecord('')
        return
      }
      if (epoch !== s.epoch || !(await arm())) throw Error()
      cover(s.output.getContext('2d'))
      if (s.native) {
        s.recorder = { native: true, ...open }
        setRecord('recording')
        const at = Date.now()
        s.clock = setInterval(
          () => setTime(Math.floor((Date.now() - at) / 1000)),
          500,
        )
        return
      }
      stream = s.output.captureStream(30)
      const rec = new MediaRecorder(stream, {
        mimeType: 'video/webm;codecs=vp8',
        videoBitsPerSecond: 4000000,
      })
      s.recorder = rec
      let queue = Promise.resolve(),
        failed = false,
        bytes = 0
      const watchdog = setTimeout(() => {
        if (bytes < 100) {
          failed = true
          stop()
        }
      }, 10000)
      rec.ondataavailable = (e) => {
        if (e.data.size)
          queue = queue
            .then(async () => {
              if (!failed) {
                await window.shield.write(await e.data.arrayBuffer())
                const previous = bytes
                bytes += e.data.size
                if (
                  previous < 100 &&
                  bytes >= 100 &&
                  rec.state === 'recording'
                ) {
                  clearTimeout(watchdog)
                  setRecord('recording')
                }
              }
            })
            .catch(() => {
              failed = true
              stop()
            })
      }
      rec.onerror = () => {
        failed = true
        stop()
      }
      rec.onstop = async () => {
        invalidate()
        clearTimeout(watchdog)
        clearInterval(s.clock)
        clearInterval(s.coverTick)
        stream.getTracks().forEach((t) => t.stop())
        await queue
        try {
          await window.shield.finish()
        } catch {
          failed = true
        }
        s.recorder = null
        setRecord('')
        setTime(0)
        say(
          failed || bytes < 100
            ? 'Recording interrupted. The file may be incomplete.'
            : 'Recording saved to your chosen file.',
        )
      }
      rec.start(500)
      s.coverTick = setInterval(() => {
        if (s.mode !== 'preview') cover(s.output.getContext('2d'))
      }, 33)
      render()
      setRecord('warming')
      const at = Date.now()
      s.clock = setInterval(
        () => setTime(Math.floor((Date.now() - at) / 1000)),
        500,
      )
    } catch {
      invalidate()
      stream?.getTracks().forEach((t) => t.stop())
      if (open) await window.shield.finish()
      setRecord('')
      say('Could not start. Choose a new filename and check the preview.')
    }
  }
  return (
    <main>
      <header>
        <div className="brand">
          <ShieldCheck />
          VopiShield
        </div>
        <small>ALPHA</small>
        <span className="spacer" />
        <span role="status">
          {online
            ? 'Native guard online'
            : 'Guard offline · recording disabled'}
        </span>
        <LockKeyhole />
        Local only
      </header>
      <section className="title">
        <div>
          <h1>Privacy studio</h1>
          <p>Choose a window, hide sensitive details and record locally.</p>
        </div>
        <button id="shield" className="danger" onClick={() => hide()}>
          <Shield /> Shield now {shortcut && <kbd>Ctrl Shift F9</kbd>}
        </button>
      </section>
      <div className="grid">
        <article>
          <div className="line">
            <Eye />
            {name && s.native ? 'Windows Graphics Capture' : 'Video preview'}
            <span className="spacer" />
            <small className={recording ? 'red' : ''}>
              {warming
                ? 'STARTING…'
                : recording
                  ? '●  ' + new Date(time * 1000).toISOString().slice(11, 19)
                  : mode === 'covered'
                    ? 'SHIELD ON'
                    : 'PRIVATE'}
            </small>
          </div>
          <div className="stage">
            <canvas
              width="1280"
              height="720"
              ref={preview}
              className={draw ? 'draw' : ''}
              onPointerDown={(e) => {
                if (draw && ready && !busy) {
                  e.currentTarget.setPointerCapture(e.pointerId)
                  s.drag = s.end = point(e)
                }
              }}
              onPointerMove={(e) => {
                if (s.drag) s.end = point(e)
              }}
              onPointerCancel={() => {
                s.drag = null
              }}
              onPointerUp={(e) => {
                if (!s.drag) return
                const m = box(s.drag, point(e))
                s.drag = null
                if (m.w >= 5 && m.h >= 5) update([...s.masks, m])
              }}
            />
            {mode === 'review' && (
              <div className="review">
                Output covered
                <button onClick={resume}>
                  {busy ? 'Resume recording' : 'Show preview'}
                </button>
              </div>
            )}
            {!ready && mode !== 'review' && (
              <div className="empty">
                <div className="emblem">
                  <ShieldCheck />
                </div>
                <h2>
                  {mode === 'loading'
                    ? 'Opening window…'
                    : mode === 'covered'
                      ? 'Privacy shield on'
                      : 'Your preview is private'}
                </h2>
                {mode === 'covered' ? (
                  <button onClick={review}>Review window</button>
                ) : (
                  mode === 'idle' && (
                    <>
                      <p>
                        {busy
                          ? 'Stop recording to select a new source.'
                          : 'Start with a window or try a sample slide.'}
                      </p>
                      {!busy && (
                        <div className="actions">
                          <button className="primary" onClick={pick}>
                            <Monitor />
                            Choose window
                          </button>
                          <button id="demo" onClick={() => load()}>
                            <Play />
                            Try demo
                          </button>
                        </div>
                      )}
                    </>
                  )
                )}
              </div>
            )}
          </div>
          <div className="line bottom">
            {s.native && !busy ? (
              <div
                className="video-options"
                role="group"
                aria-label="Window recording settings"
              >
                {[
                  ['height', 'Resolution', 'p'],
                  ['fps', 'Frame rate', ' FPS'],
                  ['mbps', 'Target bitrate', ' Mbps'],
                ].map(([key, label, unit]) => (
                  <label key={key}>
                    {label}
                    <select
                      id={'video-' + key}
                      value={settings[key]}
                      onChange={(event) =>
                        updateVideo(key, Number(event.target.value))
                      }
                    >
                      {options[key].map((value) => (
                        <option key={value} value={value}>
                          {value}
                          {unit}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            ) : (
              <div>
                <strong>
                  {s.native
                    ? `${settings.height}p · ${settings.fps} FPS · ${settings.mbps} Mbps · ${s.recorder?.format || 'Video'}`
                    : '720p · WebM'}
                </strong>
                <p>
                  {s.native
                    ? (s.recorder?.encoder || 'Auto encoder') + ' · No audio'
                    : 'Video only · No audio'}
                </p>
              </div>
            )}
            <span className="spacer" />
            <button
              id="record"
              className={recording ? 'danger' : 'primary'}
              disabled={
                busy ? !recording : !online || !ready || draw || applying
              }
              onClick={recording ? stop : start}
            >
              {recording ? <Square /> : <Video />}
              {warming
                ? 'Stop startup'
                : recording
                  ? 'Stop recording'
                  : busy
                    ? 'Please wait…'
                    : 'Record video'}
            </button>
          </div>
        </article>
        <aside>
          <article>
            <div className="line">
              <Monitor />
              Source
            </div>
            <button
              className="source"
              disabled={busy || mode === 'loading'}
              onClick={pick}
            >
              <span>{name || 'Select a window'}</span>
              <ChevronRight />
            </button>
            {name && !busy && (
              <button
                className="plain"
                onClick={() => {
                  reset()
                  say('')
                }}
              >
                Disconnect
              </button>
            )}
          </article>
          <article>
            <div className="line">
              <SquareDashed />
              {s.native && name ? 'GPU privacy masks' : 'Privacy masks'}
              <span className="spacer" />
              <small>{masks.length}</small>
            </div>
            <p>
              {applying
                ? 'Applying GPU masks…'
                : masks.length >= 64
                  ? '64 masks in use. Remove one to add another.'
                  : draw
                    ? 'Drag across the preview to cover an area.'
                    : busy
                      ? 'Stop recording to edit masks.'
                      : 'Black out fixed areas before recording. Masks stay in place when content moves.'}
            </p>
            <div className="list">
              {masks.map((_, i) => (
                <button
                  disabled={busy || applying || !ready}
                  key={i}
                  onClick={() => update(masks.filter((_, k) => i !== k))}
                >
                  Remove mask {i + 1}
                  <Trash2 />
                </button>
              ))}
            </div>
            <button
              className="add"
              id="mask"
              disabled={!ready || busy || applying || masks.length >= 64}
              onClick={() => {
                s.drag = null
                setDraw(!draw)
              }}
            >
              {draw ? <X /> : <Plus />}
              {draw ? 'Cancel drawing' : 'Draw mask'}
            </button>
          </article>
          <div className="hint">
            <Keyboard />
            <p>
              {shortcut
                ? 'Ctrl + Shift + F9 covers this video.'
                : 'Shortcut unavailable. Use Shield now.'}{' '}
              Other apps and screen shares are unaffected.
            </p>
          </div>
        </aside>
      </div>
      <p role="status">{notice}</p>
      <template id="wgc" />
      <dialog ref={dialog}>
        <div className="line">
          Choose a window
          <span className="spacer" />
          <button onClick={() => dialog.current.close()}>
            <X />
          </button>
        </div>
        <p>Only the selected window will appear in your preview.</p>
        {windows?.length ? (
          windows.map((w, i) => (
            <button key={i} onClick={() => load(i)}>
              <span>{w}</span>
              <ArrowUpRight />
            </button>
          ))
        ) : (
          <p>
            {windows
              ? 'No available windows. Open an app and try again.'
              : 'Finding windows…'}
          </p>
        )}
      </dialog>
    </main>
  )
}
