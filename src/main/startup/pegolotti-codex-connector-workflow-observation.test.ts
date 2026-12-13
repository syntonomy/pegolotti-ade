import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { ConnectorWorkflowContext } from '../pegolotti/connector-workflow-authoring'
import { saveConnectorWorkflowDraft } from '../pegolotti/connector-workflow-authoring'
import {
  readConnectorWorkflowRecord,
  saveConnectorWorkflowRecord
} from '../pegolotti/connector-workflow-store'
import { readConnectorWorkflowSummary } from '../pegolotti/connector-workflow-plan'
import { checkpointConnectorPortalObservation } from './pegolotti-codex-connector-workflow-observation'

const fixture = vi.hoisted<{ context?: ConnectorWorkflowContext }>(() => ({}))
vi.mock('./pegolotti-codex-connector-workflow', () => ({
  connectorWorkerWorkflowContext: () => fixture.context
}))
vi.mock('../pegolotti/connector-portal-onboarding', () => ({
  readConnectorPortalStatus: () => undefined
}))

it('records freshly authenticated repair sources without requiring another onboarding connection', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'pegolotti-repair-workflow-'))
  const origin = 'https://supplier.example.com'
  const taskId = 'task_111111111111'
  const owner = { dispatchId: 'ctx_111111111111', sessionId: 'worker-one', fence: 1 }
  const store = {
    readWorkflow: (id: string, value: string) => readConnectorWorkflowRecord(directory, id, value),
    saveWorkflow: (record: Parameters<typeof saveConnectorWorkflowRecord>[1], revision: number) =>
      saveConnectorWorkflowRecord(directory, record, revision)
  }
  fixture.context = { store, taskId, origin, owner, current: () => true }
  const scope = {
    profileId: 'restaurant',
    dispatchId: owner.dispatchId,
    workerSessionId: owner.sessionId,
    isCurrent: () => true,
    isCoordinatorCurrent: () => true,
    request: {
      runId: 'run_111111111111',
      taskId,
      status: 'dispatched' as const,
      origin,
      seedOrigin: origin,
      portal: origin,
      name: 'Fournisseur',
      requiresPortalPreview: false,
      repair: {
        supplierId: 'bullays' as const,
        incidentId: 'review',
        replacesDispatchId: 'ctx_222222222222',
        operation: 'catalogue' as const
      }
    }
  }
  const toolOrigin = { sessionId: owner.sessionId, workspaceId: 'folder:connectors', fence: 1 }
  try {
    await checkpointConnectorPortalObservation(
      scope,
      toolOrigin,
      { chemin: '/catalogue' },
      { path: '/catalogue' }
    )
    expect(store.readWorkflow(taskId, origin)).toBeNull()
    for (const path of ['/account', '/catalogue', '/orders', '/cart']) {
      await checkpointConnectorPortalObservation(
        scope,
        toolOrigin,
        { chemin: path },
        { path },
        { authenticated: true }
      )
    }
    const record = await saveConnectorWorkflowDraft({
      ...fixture.context,
      blob: JSON.stringify({
        version: 1,
        name: 'Fournisseur',
        origin,
        loginPath: '/login',
        routes: {
          account: '/account',
          catalogue: '/catalogue',
          orders: '/orders',
          cart: '/cart',
          cartMutation: '/cart'
        },
        invoiceImport: { mode: 'manual', reason: 'Les factures sont envoyées par e-mail.' },
        orderSource: 'portal'
      })
    })
    const summary = readConnectorWorkflowSummary(record)
    expect(summary.steps.map(({ phase, state }) => [phase, state])).toEqual([
      ['decouvrir', 'verified'],
      ['construire', 'verified'],
      ['recette-fictive', 'ready'],
      ['recette-portail', 'locked'],
      ['activer', 'locked'],
      ['importer', 'locked']
    ])
    expect(summary.roles.some(({ role }) => role === 'invoices')).toBe(false)
  } finally {
    fixture.context = undefined
    rmSync(directory, { recursive: true, force: true })
  }
})
