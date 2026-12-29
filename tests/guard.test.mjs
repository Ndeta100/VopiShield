import test from 'node:test'
import assert from 'node:assert/strict'

// Executable design model only. The receiver supplies monotonic time in ms.
class Receiver {
  generation = 0
  pending = false
  approved = false
  lastFrame = null
  sequence = 0

  cover() {
    this.generation++
    this.pending = this.approved = false
    this.lastFrame = null
    this.sequence = 0
  }

  preview() {
    this.cover()
    this.pending = true
    return this.generation
  }

  approve(id) {
    if (this.pending && id === this.generation) {
      this.pending = false
      this.approved = true
    }
  }

  output(now) {
    if (this.lastFrame !== null && now - this.lastFrame >= 250) this.cover()
    return this.lastFrame === null ? 'cover' : 'video'
  }

  frame(id, sequence, now) {
    this.output(now) // Check expiry before accepting a late frame.
    if (!this.approved || id !== this.generation || sequence <= this.sequence) return
    this.lastFrame = now
    this.sequence = sequence
  }
}

test('start and private preview remain covered until approval and a fresh frame', () => {
  const r = new Receiver()
  assert.equal(r.output(0), 'cover')
  const id = r.preview()
  r.frame(id, 1, 0)
  r.approve(id)
  assert.equal(r.output(1), 'cover')
  r.frame(id, 2, 2)
  assert.equal(r.output(2), 'video')
})

test('emergency cover invalidates queued approvals and frames', () => {
  const r = new Receiver()
  const id = r.preview()
  r.approve(id)
  r.frame(id, 1, 0)
  r.cover()
  r.approve(id)
  r.frame(id, 2, 1)
  assert.equal(r.output(1), 'cover')
})

test('old approval cannot authorize a replacement window', () => {
  const r = new Receiver()
  const old = r.preview()
  const next = r.preview()
  r.approve(old)
  r.frame(next, 1, 1)
  assert.equal(r.output(1), 'cover')
  r.approve(next)
  r.frame(old, 2, 2)
  assert.equal(r.output(2), 'cover')
  r.frame(next, 1, 3)
  assert.equal(r.output(3), 'video')
})

test('repeated frames do not postpone the deadline', () => {
  const r = new Receiver()
  const id = r.preview()
  r.approve(id)
  r.frame(id, 1, 0)
  r.frame(id, 1, 249)
  assert.equal(r.output(249), 'video')
  assert.equal(r.output(250), 'cover')
})

test('late frame cannot restart a stalled stream between timer ticks', () => {
  const r = new Receiver()
  const id = r.preview()
  r.approve(id)
  r.frame(id, 1, 0)
  r.frame(id, 2, 251)
  assert.equal(r.output(251), 'cover')
})
