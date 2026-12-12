import { expect, it } from 'vitest'
import { connectorDiagnosisConcluded } from './connector-supplier-repairs'

const incident = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-3d2f8e7b1c90',
  operation: 'orders' as const,
  lastAt: '2026-12-08T20:54:06.000Z'
}
const diagnosis = (completedAt: string | null, status: 'completed' | 'failed' = 'completed') => ({
  task: { status, completed_at: completedAt, spec: '', result: null },
  repair: { diagnosis: true as const, incidentId: incident.id, operation: 'orders' as const }
})

it('remembers a diagnosis conclusion until the incident occurs again', () => {
  expect(connectorDiagnosisConcluded([diagnosis('2026-12-08 20:56:30')], incident)).toBe(true)
  expect(
    connectorDiagnosisConcluded([diagnosis('2026-12-08 20:56:30')], {
      ...incident,
      lastAt: '2026-12-09T07:30:00.000Z'
    })
  ).toBe(false)
  expect(connectorDiagnosisConcluded([diagnosis('2026-12-08 20:56:30', 'failed')], incident)).toBe(
    false
  )
  expect(
    connectorDiagnosisConcluded([diagnosis('2026-12-08 20:56:30')], {
      ...incident,
      operation: 'invoice-list'
    })
  ).toBe(false)
})
