import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { collectLocalizationCandidates } from './audit-localization-coverage.mjs'

it('distinguishes conditional display text from machine error identifiers', () => {
  const source = [
    'const reply = {',
    "  error: ready ? 'machine_error_code' : 'Readable failure',",
    "  description: ready ? 'Branch one' : 'Branch two'",
    '}'
  ].join('\n')
  expect(
    collectLocalizationCandidates(resolve('src/renderer/src/Fixture.tsx'), source).map(
      ({ kind, text }) => ({ kind, text })
    )
  ).toEqual([
    { kind: 'object-property:error', text: 'Readable failure' },
    { kind: 'object-property:description', text: 'Branch one' },
    { kind: 'object-property:description', text: 'Branch two' }
  ])
})
