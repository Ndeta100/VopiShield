import { expect, test } from 'vitest'
import { isBrowser } from '../../../src/renderer/lib/browsers'

test.each([
  ['Inbox - Google Chrome', true],
  ['News and 3 more pages - Personal - Microsoft\u200b Edge', true],
  ['Docs — Mozilla Firefox', true],
  ['Docs — Mozilla Firefox (Private Browsing)', true],
  ['Google Chrome tips.docx - Word', false],
  ['Search', false],
])('%s', (title, expected) => {
  expect(isBrowser(title)).toBe(expected)
})
