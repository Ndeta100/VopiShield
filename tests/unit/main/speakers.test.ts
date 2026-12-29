import { expect, test } from 'vitest'
import { parseSpeakers } from '../../../src/main/recording/speakers'

test('reads one device per line and skips anything else', () => {
  expect(parseSpeakers('{0}.{a}\tCâble (VB)\r\nnoise\r\n\tno id\r\n')).toEqual([
    { id: '{0}.{a}', name: 'Câble (VB)' },
  ])
})
