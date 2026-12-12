import { expect, it } from 'vitest'
import { connectorRepairRecurred } from './connector-repair-episode'

it('counts only failures logged after the replacement went live as a recurrence', () => {
  const task = { status: 'completed' as const }
  const repair = { replacesDispatchId: 'ctx_old' }
  const active = { dispatchId: 'ctx_new', activatedAt: '2026-12-12T12:03:00.000Z' }

  expect(connectorRepairRecurred(task, repair, active, '2026-12-12T12:01:00.000Z')).toBe(false)
  expect(connectorRepairRecurred(task, repair, active, '2026-12-12T12:04:00.000Z')).toBe(true)
  expect(
    connectorRepairRecurred(task, repair, { dispatchId: 'ctx_new' }, '2026-12-12T12:04:00.000Z')
  ).toBe(false)
})
