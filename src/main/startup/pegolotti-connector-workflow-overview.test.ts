import { expect, it } from 'vitest'
import type { PegolottiCatalogueState } from '../../shared/pegolotti-catalogue'
import { newConnectorWorkflow } from '../pegolotti/connector-workflow-plan'
import { readConnectorWorkflowOverview } from './pegolotti-connector-workflow-overview'

it('projects a rejected native activation as needing repair and blocks import for the same attempt', async () => {
  const record = newConnectorWorkflow('task_111111111111', 'https://supplier.example.com', {
    dispatchId: 'ctx_111111111111',
    sessionId: 'worker',
    fence: 7
  })
  record.steps.find((step) => step.phase === 'activer')!.state = 'ready'
  const input = {
    taskId: record.taskId,
    origin: record.origin,
    dispatchId: record.owner.dispatchId,
    store: { readWorkflow: async () => record },
    receipt: {
      status: 'rejected' as const,
      reason: 'recipe-failed' as const,
      diagnostic: {
        stage: 'catalogue' as const,
        code: 'live-read-budget-exceeded',
        message: 'Budget exceeded.'
      }
    },
    current: () => {},
    readImport: async (): Promise<never> => {
      throw new Error('Rejected activation has no import.')
    }
  }
  const result = await readConnectorWorkflowOverview(input)
  expect(result?.steps.filter((step) => ['activer', 'importer'].includes(step.phase))).toEqual([
    {
      phase: 'activer',
      state: 'needs-fix',
      blockedBy: [],
      diagnosticCode: 'live-read-budget-exceeded'
    },
    { phase: 'importer', state: 'locked', blockedBy: ['activer'] }
  ])
  expect(
    await readConnectorWorkflowOverview({ ...input, dispatchId: 'ctx_222222222222' })
  ).toBeNull()
})

it('projects an activated integrated reader from its portal proof and waits for the real import', async () => {
  const record = newConnectorWorkflow('task_111111111111', 'https://supplier.example.com', {
    dispatchId: 'ctx_111111111111',
    sessionId: 'worker',
    fence: 7
  })
  record.recovery = {
    attempts: 1,
    signature: 'waiting-for-activation',
    nextAt: 0,
    state: 'waiting-user',
    code: 'coordinator-answer-pending'
  }
  const catalogue: PegolottiCatalogueState = {
    supplierId: 'connector-1111111111111111',
    status: 'running',
    count: 1,
    batches: 1,
    inspectedCount: 1,
    expectedCount: null,
    error: null,
    updatedAt: '2026-12-08T10:00:00.000Z',
    importAvailable: true,
    cartAvailable: false,
    canChangeVariant: false
  }
  const input = {
    taskId: record.taskId,
    origin: record.origin,
    dispatchId: record.owner.dispatchId,
    store: { readWorkflow: async () => record },
    receipt: {
      status: 'activated' as const,
      supplierId: 'connector-1111111111111111' as const,
      commit: 'a'.repeat(64),
      portalProof: {
        source: 'portal' as const,
        protocol: 'easycmd' as const,
        session: 'verified' as const,
        catalogue: 'sample-verified' as const,
        orderEntry: 'editable-draft' as const,
        orderDraft: {
          source: 'native-observation' as const,
          form: 'editable-with-separate-submit' as const,
          routes: 'verified' as const,
          cart: { operations: ['read', 'add', 'set-quantity', 'restore'], restored: true as const }
        }
      }
    },
    current: () => {},
    readImport: async () => ({
      catalogue,
      supplier: {
        id: 'connector-1111111111111111' as const,
        name: 'Fournisseur',
        description: '',
        status: 'done' as const,
        lastSyncedAt: '2026-12-08T10:00:00.000Z',
        nextRunAt: null,
        monitoring: true,
        error: null
      }
    })
  }
  const running = await readConnectorWorkflowOverview(input)
  expect(running?.steps).toEqual([
    { phase: 'decouvrir', state: 'verified', blockedBy: [], proofKind: 'native-observation' },
    { phase: 'recette-portail', state: 'verified', blockedBy: [], proofKind: 'native-read' },
    { phase: 'activer', state: 'verified', blockedBy: [], proofKind: 'native-activation' },
    {
      phase: 'importer',
      state: 'running',
      blockedBy: [],
      diagnosticCode: 'initial-import-pending'
    }
  ])
  expect(running?.roles).toMatchObject([
    {
      role: 'account',
      steps: [
        { phase: 'decouvrir', state: 'verified', blockedBy: [], proofKind: 'native-observation' },
        { phase: 'recette-portail', state: 'verified', blockedBy: [], proofKind: 'native-read' }
      ]
    },
    {
      role: 'catalogue',
      steps: [
        { phase: 'decouvrir', state: 'verified', blockedBy: [], proofKind: 'native-observation' },
        { phase: 'recette-portail', state: 'verified', blockedBy: [], proofKind: 'native-read' }
      ]
    },
    {
      role: 'cart',
      steps: [
        { phase: 'decouvrir', state: 'verified', proofKind: 'native-observation' },
        { phase: 'recette-portail', state: 'verified', proofKind: 'native-cart' }
      ]
    },
    {
      role: 'cartChange',
      steps: [
        { phase: 'decouvrir', state: 'verified', proofKind: 'native-observation' },
        { phase: 'recette-portail', state: 'verified', proofKind: 'native-cart' }
      ]
    }
  ])
  expect(running?.recovery).toBeUndefined()

  catalogue.status = 'complete'
  const complete = await readConnectorWorkflowOverview(input)
  expect(complete?.steps.at(-1)).toEqual({
    phase: 'importer',
    state: 'verified',
    blockedBy: [],
    proofKind: 'native-import'
  })
  const legacy = await readConnectorWorkflowOverview({
    ...input,
    receipt: {
      ...input.receipt,
      portalProof: {
        source: 'portal',
        protocol: 'easycmd',
        session: 'verified',
        catalogue: 'sample-verified',
        orderEntry: 'direct'
      }
    }
  })
  expect(legacy?.steps.find(({ phase }) => phase === 'decouvrir')).toMatchObject({
    state: 'needs-fix',
    diagnosticCode: 'order-workflow-unverified'
  })
  expect(legacy?.steps.at(-1)).toMatchObject({ state: 'verified', proofKind: 'native-import' })

  const scripted = await readConnectorWorkflowOverview({
    ...input,
    receipt: {
      status: 'activated',
      supplierId: 'connector-1111111111111111',
      commit: 'b'.repeat(64)
    }
  })
  expect(scripted?.steps.map(({ phase }) => phase)).toEqual([
    'decouvrir',
    'construire',
    'recette-fictive',
    'recette-portail',
    'activer',
    'importer'
  ])
})

it('settles the import on a final partial run and keeps it running while a document retry waits', async () => {
  const record = newConnectorWorkflow('task_222222222222', 'https://supplier.example.com', {
    dispatchId: 'ctx_222222222222',
    sessionId: 'worker',
    fence: 3
  })
  const supplier = {
    id: 'connector-2222222222222222' as const,
    name: 'Fournisseur',
    description: '',
    status: 'partial' as const,
    lastSyncedAt: '2026-12-13T19:29:12.852Z',
    nextRunAt: null,
    monitoring: true,
    error: 'Les factures du portail restent indisponibles.'
  }
  const overview = (documentRecoveryPending?: true) =>
    readConnectorWorkflowOverview({
      taskId: record.taskId,
      origin: record.origin,
      dispatchId: record.owner.dispatchId,
      store: { readWorkflow: async () => record },
      receipt: {
        status: 'activated',
        supplierId: 'connector-2222222222222222',
        commit: 'c'.repeat(64)
      },
      current: () => {},
      readImport: async () => ({
        catalogue: {
          supplierId: 'connector-2222222222222222',
          status: 'complete',
          count: 1,
          batches: 1,
          inspectedCount: 1,
          expectedCount: null,
          error: null,
          updatedAt: '2026-12-13T19:29:12.852Z',
          importAvailable: true,
          cartAvailable: false,
          canChangeVariant: false
        },
        supplier: { ...supplier, ...(documentRecoveryPending && { documentRecoveryPending }) }
      })
    })
  expect((await overview())?.steps.at(-1)).toEqual({
    phase: 'importer',
    state: 'verified',
    blockedBy: [],
    proofKind: 'native-import',
    diagnosticCode: 'documents-partial'
  })
  expect((await overview(true))?.steps.at(-1)).toEqual({
    phase: 'importer',
    state: 'running',
    blockedBy: [],
    diagnosticCode: 'documents-recovery-scheduled'
  })
})
