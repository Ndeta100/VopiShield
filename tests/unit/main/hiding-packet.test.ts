import { expect, test } from 'vitest'
import {
  encodeHiding,
  encodeStyle,
} from '../../../src/main/capture/hiding-packet'
import { DEFAULT_HIDING, hidingSchema } from '../../../src/shared/schemas'

test('packs flags and zero-terminated UTF-16 words', () => {
  const data = encodeHiding({
    emails: true,
    cards: false,
    keys: true,
    browser: false,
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

test('keeps rules that were saved before browser pages existed', () => {
  const { browser, ...old } = DEFAULT_HIDING
  expect(browser).toBe(false)
  expect(hidingSchema.parse({ ...old, words: ['Ann'] })).toEqual({
    ...DEFAULT_HIDING,
    words: ['Ann'],
  })
  expect(encodeHiding({ ...DEFAULT_HIDING, browser: true })[0]).toBe(15)
})

test('packs the look of covers', () => {
  expect(encodeStyle({ look: 'solid', color: '#1f6bff' })).toBe(0x1f6bff)
  expect(encodeStyle({ look: 'frosted', color: '#1f6bff' })).toBe(0x01000000)
})
