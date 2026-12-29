import { expect, test, vi } from 'vitest'
import { selectEncoder, type Codec } from '../../../src/main/recording/encoding'

test.each(['amf_gpu', 'nvenc', 'amf', 'qsv', 'x264'] as const)(
  'MP4 stops at the first working encoder: %s',
  async (codec) => {
    const tried: Codec[] = []
    const selected = await selectEncoder('clip.MP4', (id) => {
      tried.push(id)
      return Promise.resolve(id === codec || id === 'x264')
    })
    expect(selected).toBe(codec)
    expect(tried.at(-1)).toBe(codec)
  },
)

test('MP4 fails when no encoder works', async () => {
  await expect(
    selectEncoder('clip.mp4', () => Promise.resolve(false)),
  ).rejects.toThrow('No H.264')
})

test('WebM and unsupported extensions never start a probe', async () => {
  const probe = vi.fn()
  await expect(selectEncoder('clip.webm', probe)).resolves.toBe('vp8')
  await expect(selectEncoder('clip.mp4.exe', probe)).rejects.toThrow(
    'Unsupported',
  )
  expect(probe).not.toHaveBeenCalled()
})
