import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { ConnectorAuthoringInput } from './connector-authoring-validation'
import type { ConnectorWorkflowStore } from './connector-workflow-authoring'
import {
  recordConnectorWorkflowObservation,
  saveConnectorWorkflowDraft
} from './connector-workflow-authoring'
import { validateConnectorAuthoring } from './connector-workflow-validation'
import { connectorRecoveryInstructions } from './connector-workflow-recovery-policy'
import {
  readConnectorWorkflowRecord,
  saveConnectorWorkflowRecord
} from './connector-workflow-store'
import { readConnectorWorkerGuide } from '../startup/pegolotti-codex-connector-workflow'

const fixture = vi.hoisted<{ store: ConnectorWorkflowStore | null }>(() => ({ store: null }))
vi.mock('../startup/pegolotti-connector-activation', () => ({
  pegolottiConnectorStoreForProfile: () => fixture.store
}))
vi.mock('./connector-authoring-validation', () => ({
  runConnectorAuthoringValidation: async (input: ConnectorAuthoringInput) =>
    input.phase === 'fictive'
      ? {
          success: true,
          recipeProof: {
            source: 'fixture',
            session: 'verified',
            catalogue: ['references', 'prices', 'pagination'],
            invoices: { mode: 'manual', reason: 'No invoice area in this fixture.' },
            orders: 'portal',
            cart: ['read', 'add', 'set-quantity', 'remove']
          },
          report: { status: 'fixtures-validated' }
        }
      : {
          success: false,
          report: {
            code: 'live-cart-test-failed',
            cart: { restored: true },
            diagnostic: {
              code: 'quantity-constraints-unverified',
              phase: 'catalogue-read',
              message: 'private-portal-message',
              accountKey: 'private-account',
              catalogueRead: {
                productCount: 42,
                minQuantityKnownCount: 0,
                quantityStepKnownCount: 2,
                quantityConstraintsKnownCount: 0,
                orderableQuantityConstraintsKnownCount: 0,
                orderableCount: 40,
                eligibleCount: 0,
                productIds: ['private-product']
              }
            }
          }
        }
}))

it('gives a new native attempt the failed draft’s quantity diagnostic without retaining private report fields', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-workflow-cart-diagnostic-'))
  const manifest = {
    version: 1,
    name: 'Fixture supplier',
    origin: 'https://supplier.example.com',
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
  }
  const store = {
    readWorkflow: (taskId: string, origin: string) =>
      readConnectorWorkflowRecord(root, taskId, origin),
    saveWorkflow: (record: Parameters<typeof saveConnectorWorkflowRecord>[1], revision: number) =>
      saveConnectorWorkflowRecord(root, record, revision)
  }
  fixture.store = store
  const owner = { dispatchId: 'ctx_111111111111', sessionId: 'worker-one', fence: 1 }
  const context = {
    store,
    taskId: 'task_111111111111',
    origin: manifest.origin,
    owner,
    current: () => true
  }
  const input: ConnectorAuthoringInput = {
    blob: JSON.stringify(manifest),
    profileId: 'fixture-profile',
    request: {
      runId: 'fixture-run',
      taskId: context.taskId,
      status: 'dispatched',
      name: manifest.name,
      origin: manifest.origin,
      seedOrigin: manifest.origin,
      portal: `${manifest.origin}/`,
      requiresPortalPreview: false
    },
    store: { activeDelivery: async () => null },
    scopeKey: 'fixture-cart-diagnostic',
    current: () => true,
    mode: 'test',
    workflow: { store, owner }
  }
  try {
    for (const role of ['account', 'catalogue', 'orders', 'cart'] as const) {
      await recordConnectorWorkflowObservation({ ...context, role, state: 'verified' })
    }
    expect(await validateConnectorAuthoring({ ...input, phase: 'fictive' })).toMatchObject({
      success: true
    })
    expect(await validateConnectorAuthoring({ ...input, phase: 'portail' })).toMatchObject({
      success: false,
      report: { code: 'live-cart-test-failed' }
    })
    const next = { dispatchId: 'ctx_222222222222', sessionId: 'worker-two', fence: 2 }
    const guide = await readConnectorWorkerGuide(
      {
        profileId: input.profileId,
        request: input.request,
        dispatchId: next.dispatchId,
        workerSessionId: next.sessionId,
        isCurrent: () => true,
        isCoordinatorCurrent: () => true
      },
      { sessionId: next.sessionId, workspaceId: 'fixture-workspace', fence: next.fence },
      'recette-portail',
      true
    )
    expect(guide.brouillon?.diagnostic).toEqual({
      code: 'quantity-constraints-unverified',
      phase: 'catalogue-read',
      catalogueRead: {
        productCount: 42,
        minQuantityKnownCount: 0,
        quantityStepKnownCount: 2,
        quantityConstraintsKnownCount: 0,
        orderableQuantityConstraintsKnownCount: 0,
        orderableCount: 40,
        eligibleCount: 0
      }
    })
    const rebound = store.readWorkflow(context.taskId, context.origin)!
    expect(rebound.owner).toEqual(next)
    expect(connectorRecoveryInstructions(rebound)).toContain('"minQuantityKnownCount":0')
    expect(connectorRecoveryInstructions(rebound)).toContain('"quantityStepKnownCount":2')
    expect(JSON.stringify(guide.brouillon)).not.toContain('private-')
    const revised = await saveConnectorWorkflowDraft({
      ...context,
      owner: next,
      blob: JSON.stringify({ ...manifest, name: 'Revised supplier' })
    })
    expect(revised.draft?.diagnostic).toBeUndefined()
  } finally {
    fixture.store = null
    rmSync(root, { force: true, recursive: true })
  }
})
