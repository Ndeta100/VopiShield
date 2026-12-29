import { expect, test } from 'vitest'
import { encodeHiding } from '../../../src/main/capture/hiding-packet'
import { DEFAULT_HIDING, hidingSchema } from '../../../src/shared/schemas'

test('packs flags and zero-terminated UTF-16 words', () => {
  const data = encodeHiding({
    emails: true,
    cards: false,
    keys: true,
    words: ['Õie', 'a\0b'],
  })
  expect(data[0]).toBe(5)
  expect(data.subarray(1).toString('utf16le')).toBe('Õie\0ab\0')
})

test('needs only the flags when no words are chosen', () => {
  expect(encodeHiding(DEFAULT_HIDING)).toEqual(Buffer.from([7]))
})

test('refuses words that would hide nearly everything', () => {
  const words = (word: string) =>
    hidingSchema.safeParse({ ...DEFAULT_HIDING, words: [word] }).success
  expect(words('a')).toBe(false)
  expect(words('  ')).toBe(false)
  expect(words('Ann')).toBe(true)
})
