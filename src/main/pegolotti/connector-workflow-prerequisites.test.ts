import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  recordConnectorWorkflowObservation,
  saveConnectorWorkflowDraft
} from './connector-workflow-authoring'
import { connectorWorkflowStep } from './connector-workflow-plan'
import {
  readConnectorWorkflowRecord,
  saveConnectorWorkflowRecord
} from './connector-workflow-store'

it('keeps a legacy recipe failure behind undiscovered prerequisites while retaining its authored draft', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-workflow-prerequisites-'))
  const origin = 'https://supplier.example.com'
  const blob = JSON.stringify({
    version: 1,
    name: 'Fixture supplier',
    origin,
    loginPath: '/login',
    routes: {
      account: '/account',
      catalogue: '/catalogue',
      orders: '/orders',
      cart: '/cart',
      cartMutation: '/cart'
    },
    invoiceImport: { mode: 'manual', reason: 'No invoice area in this fixture.' },
    orderSource: 'portal'
  })
  const store = {
    readWorkflow: (taskId: string, value: string) =>
      readConnectorWorkflowRecord(root, taskId, value),
    saveWorkflow: (record: Parameters<typeof saveConnectorWorkflowRecord>[1], revision: number) =>
      saveConnectorWorkflowRecord(root, record, revision)
  }
  const context = {
    store,
    origin,
    taskId: 'task_111111111111',
    owner: { dispatchId: 'ctx_111111111111', sessionId: 'worker-one', fence: 1 },
    current: () => true
  }
  try {
    await saveConnectorWorkflowDraft({ ...context, blob })
    const legacy = store.readWorkflow(context.taskId, origin)
    if (!legacy) {
      throw new Error('The authored workflow was not saved.')
    }
    Object.assign(connectorWorkflowStep(legacy, 'construire'), {
      state: 'verified',
      proofKind: 'native-draft',
      blockedBy: []
    })
    Object.assign(connectorWorkflowStep(legacy, 'recette-fictive'), {
      state: 'needs-fix',
      diagnosticCode: 'operation-failed'
    })
    store.saveWorkflow(legacy, legacy.revision)
    const saved = store.readWorkflow(context.taskId, origin)
    expect(saved?.steps.find(({ phase }) => phase === 'construire')).toMatchObject({
      state: 'locked',
      blockedBy: ['decouvrir']
    })
    expect(saved?.steps.find(({ phase }) => phase === 'recette-fictive')).toMatchObject({
      state: 'locked',
      blockedBy: ['construire'],
      lastDiagnosticCode: 'operation-failed'
    })
    expect(
      saved?.steps.find(({ phase }) => phase === 'recette-fictive')?.diagnosticCode
    ).toBeUndefined()
    expect(saved?.draft?.manifest).toBe(blob)
    expect(
      saved?.roles
        .find(({ role }) => role === 'catalogue')
        ?.steps.find(({ phase }) => phase === 'construire')
    ).toMatchObject({ state: 'locked', blockedBy: ['decouvrir'] })
    await recordConnectorWorkflowObservation({ ...context, role: 'account', state: 'verified' })
    expect(
      store.readWorkflow(context.taskId, origin)?.steps.find(({ phase }) => phase === 'construire')
        ?.state
    ).toBe('locked')
    await recordConnectorWorkflowObservation({ ...context, role: 'catalogue', state: 'verified' })
    expect(
      store.readWorkflow(context.taskId, origin)?.steps.find(({ phase }) => phase === 'decouvrir')
        ?.state
    ).toBe('ready')
    await recordConnectorWorkflowObservation({ ...context, role: 'orders', state: 'verified' })
    await recordConnectorWorkflowObservation({ ...context, role: 'cart', state: 'verified' })
    const discovered = store.readWorkflow(context.taskId, origin)
    expect(discovered?.steps.find(({ phase }) => phase === 'construire')).toMatchObject({
      state: 'verified',
      proofKind: 'native-draft'
    })
    expect(discovered?.steps.find(({ phase }) => phase === 'recette-fictive')).toMatchObject({
      state: 'ready',
      lastDiagnosticCode: 'operation-failed'
    })
    expect(
      discovered?.steps.find(({ phase }) => phase === 'recette-fictive')?.proofKind
    ).toBeUndefined()
    expect(
      discovered?.roles
        .find(({ role }) => role === 'catalogue')
        ?.steps.find(({ phase }) => phase === 'recette-portail')
    ).toMatchObject({ state: 'locked', blockedBy: ['recette-fictive'] })
    expect(discovered?.steps.find(({ phase }) => phase === 'recette-portail')).toMatchObject({
      state: 'locked',
      blockedBy: ['recette-fictive']
    })
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
})
