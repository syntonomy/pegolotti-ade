import { expect, it } from 'vitest'
import { distributionRegressions } from './distribution-regression-check.mjs'

it('rejects increased and new debt while allowing a reduction in another existing file', () => {
  const snapshot = (observations) => ({
    schemaVersion: 1,
    checks: [
      'sync-fs',
      'blocking-helper',
      'blocking-api',
      'react-compiler',
      'host-list',
      'focus-read',
      'recurring-timer',
      'direct-link',
      'runtime-electron',
      'dead-classes'
    ],
    observations
  })
  expect(
    distributionRegressions(
      snapshot([
        { check: 'sync-fs', file: 'src/main/debt.ts', rule: 'sync-fs', count: 3 },
        { check: 'sync-fs', file: 'src/main/repaired.ts', rule: 'sync-fs', count: 2 }
      ]),
      snapshot([
        { check: 'sync-fs', file: 'src/main/debt.ts', rule: 'sync-fs', count: 4 },
        { check: 'sync-fs', file: 'src/main/repaired.ts', rule: 'sync-fs', count: 1 },
        {
          check: 'runtime-electron',
          file: 'src/main/new-runtime.ts',
          rule: 'electron-import',
          count: 1
        }
      ])
    )
  ).toEqual([
    {
      check: 'runtime-electron',
      file: 'src/main/new-runtime.ts',
      rule: 'electron-import',
      before: 0,
      after: 1
    },
    { check: 'sync-fs', file: 'src/main/debt.ts', rule: 'sync-fs', before: 3, after: 4 }
  ])
})
