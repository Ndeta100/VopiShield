import type { CoverStyle, Hiding } from '../../shared/schemas'

/**
 * Packs the rules for decodeRules in native/capture/addon.cpp: one byte of
 * flags, then every word as UTF-16 with a closing zero.
 */
export function encodeHiding(rules: Hiding): Buffer {
  const { emails, cards, keys, browser, words } = rules
  const flags = [emails, cards, keys, browser].reduce(
    (sum, on, bit) => sum | (Number(on) << bit),
    0,
  )
  const text = words.map((word) => word.replaceAll('\0', '') + '\0').join('')
  return Buffer.concat([Buffer.from([flags]), Buffer.from(text, 'utf16le')])
}

/** Packs the look of covers for command 8 in native/capture/addon.cpp. */
export const encodeStyle = ({ look, color }: CoverStyle): number =>
  look === 'frosted' ? 0x01000000 : parseInt(color.slice(1), 16)
