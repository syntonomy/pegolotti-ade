import { expect, it } from 'vitest'
import { sliceConnectorText } from './connector-portal-text-slice'

it('returns script source as written and finds a searched text in it', () => {
  const source = 'return e?t(e):n?r(1,2):o'
  expect(sliceConnectorText(source)).toMatchObject({
    source: 'return e?t(e):n?r(1,2):o',
    total: 24,
    nextOffset: null
  })
  expect(sliceConnectorText(source, { search: 'R(1' })).toMatchObject({
    matches: [{ offset: 16, extrait: 'return e?t(e):n?r(1,2):o' }]
  })
  expect(sliceConnectorText('a'.repeat(3000), { offset: 1000, length: 1024 })).toMatchObject({
    offset: 1000,
    nextOffset: 2024,
    truncated: true
  })
})
