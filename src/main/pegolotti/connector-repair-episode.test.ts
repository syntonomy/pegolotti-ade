import { expect, it } from 'vitest'
import { connectorRepairRecurred } from './connector-repair-episode'

it('counts only failures logged after the replacement went live as a recurrence', () => {
  const task = { status: 'completed' as const, result: null }
  const repair = { replacesDispatchId: 'ctx_old' }
  const active = { dispatchId: 'ctx_new', activatedAt: '2026-12-12T12:03:00.000Z' }

  expect(
    connectorRepairRecurred(task, repair, active, {
      firstAt: '2026-12-12T12:01:00.000Z',
      lastAt: '2026-12-12T12:01:00.000Z'
    })
  ).toBe(false)
  expect(
    connectorRepairRecurred(task, repair, active, {
      firstAt: '2026-12-12T12:04:00.000Z',
      lastAt: '2026-12-12T12:04:00.000Z'
    })
  ).toBe(true)
  expect(
    connectorRepairRecurred(
      task,
      repair,
      { dispatchId: 'ctx_new' },
      { firstAt: '2026-12-12T12:04:00.000Z', lastAt: '2026-12-12T12:04:00.000Z' }
    )
  ).toBe(false)
})

it('reopens a repair closed with nothing left to repair only for an incident reopened since', () => {
  const task = {
    status: 'completed' as const,
    result: JSON.stringify({
      kind: 'pegolotti-connector-repair-resolved',
      previousResult: null,
      resolvedAt: Date.parse('2026-12-14T21:30:00.000Z')
    })
  }
  const repair = { replacesDispatchId: 'ctx_old' }
  const active = { dispatchId: 'ctx_old', activatedAt: '2026-12-01T00:00:00.000Z' }
  const lastAt = '2026-12-14T22:00:00.000Z'

  expect(
    connectorRepairRecurred(task, repair, active, { firstAt: '2026-12-14T20:00:00.000Z', lastAt })
  ).toBe(false)
  expect(
    connectorRepairRecurred(task, repair, active, { firstAt: '2026-12-14T21:45:00.000Z', lastAt })
  ).toBe(true)
})
