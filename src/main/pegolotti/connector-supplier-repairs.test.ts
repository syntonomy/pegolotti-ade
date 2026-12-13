import { expect, it } from 'vitest'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { pegolottiConnectorIdForOrigin } from './connector-activation-record'
import { connectorRepairTaskId } from './connector-repair-task'
import {
  connectorDiagnosisConcluded,
  connectorSupplierRepairs,
  openConnectorSupplierRepair
} from './connector-supplier-repairs'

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

it('finds a repair across runs but leaves an undispatched one of an earlier run behind', () => {
  const db = new OrchestrationDb(':memory:')
  try {
    const run = (uuid: string) =>
      db.createRun({
        objective: 'Création des connecteurs Pegolotti',
        coordinatorHandle: null,
        coordinatorPaneKey: null,
        coordinatorOrcaSessionId: createOrcaSessionId(() => uuid)
      }).id
    const earlier = run('e7e51caf-e6a1-4ca7-a423-07d34ef4866d')
    const current = run('9247dfc7-aa9f-45bc-9cbd-01cb08a41d93')
    const supplierId = pegolottiConnectorIdForOrigin('https://dessert.example.com')
    const repairId = connectorRepairTaskId(earlier, supplierId, incident.id)
    db.createTask({
      id: repairId,
      runId: earlier,
      spec: `Connecteur Pegolotti ADE https://dessert.example.com\nFournisseur demandé Desserts\nRéparation du connecteur ${supplierId} ${incident.id} ctx_222222222222\nOpération catalogue`
    })
    const repairs = connectorSupplierRepairs({ getOrchestrationDb: () => db }, supplierId)
    expect(openConnectorSupplierRepair(repairs, earlier, 'ctx_222222222222', 'catalogue')).toEqual({
      runId: earlier,
      taskId: repairId,
      status: 'ready'
    })
    expect(openConnectorSupplierRepair(repairs, current, 'ctx_222222222222', 'catalogue')).toBe(
      null
    )
  } finally {
    db.close()
  }
})
