import test from 'node:test'
import assert from 'node:assert/strict'
import encoding from '../desktop/encoding.cjs'

test('MP4 picks the first working hardware encoder before CPU fallback', async () => {
  for (const codec of ['amf_gpu', 'nvenc', 'amf', 'qsv', 'x264']) {
    const tried = []
    const selected = await encoding.selectEncoder('clip.MP4', async (id) => {
      tried.push(id)
      return id === codec || id === 'x264'
    })
    assert.equal(selected, codec)
    assert.equal(tried.at(-1), codec)
  }
  await assert.rejects(encoding.selectEncoder('clip.mp4', async () => false))
})

test('WebM stays on VP8 and unsupported extensions never start a probe', async () => {
  const unexpected = () => assert.fail('Unexpected probe')
  assert.equal(await encoding.selectEncoder('clip.webm', unexpected), 'vp8')
  await assert.rejects(
    encoding.selectEncoder('clip.mp4.exe', unexpected),
    /Unsupported/,
  )
})
