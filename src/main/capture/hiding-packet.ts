import type { Hiding } from '../../shared/schemas'

/**
 * Packs the rules for decodeRules in native/capture/addon.cpp: one byte of
 * flags, then every word as UTF-16 with a closing zero.
 */
export function encodeHiding({ emails, cards, keys, words }: Hiding): Buffer {
  const flags = Number(emails) | (Number(cards) << 1) | (Number(keys) << 2)
  const text = words.map((word) => word.replaceAll('\0', '') + '\0').join('')
  return Buffer.concat([Buffer.from([flags]), Buffer.from(text, 'utf16le')])
}
