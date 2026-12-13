import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import {
  connectorCartQualificationIssue,
  type ConnectorCartReviewInput
} from './connector-cart-qualification'
import { recordConnectorCartReview } from './connector-cart-review'
import {
  mutateConnectorWorkflow,
  recordConnectorWorkflowObservation,
  recordConnectorWorkflowPhase,
  recordConnectorWorkflowSource,
  saveConnectorWorkflowDraft,
  type ConnectorWorkflowContext
} from './connector-workflow-authoring'
import { connectorWorkflowStep } from './connector-workflow-plan'
import {
  readConnectorWorkflowRecord,
  saveConnectorWorkflowRecord
} from './connector-workflow-store'

const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
  version: 1,
  name: 'Fixture supplier',
  origin: 'https://supplier.example.com',
  loginPath: '/login',
  mode: 'catalogue-read-only',
  catalogueCoverage: 'partial',
  routes: { account: '/account', catalogue: '/catalogue' },
  invoiceImport: { mode: 'manual', reason: 'No verified invoice area.' },
  orderSource: 'invoice',
  checkout: { state: 'unavailable', reason: 'No reversible cart established.' },
  recipe: {
    account: { id: 'buyer', authenticated: true },
    catalogueFirst: {
      products: [{ id: 'p1', name: 'Rice', amountCents: 100, taxBasis: 'HT' }],
      nextCursor: null
    }
  }
})
const review: ConnectorCartReviewInput = {
  classification: 'absent',
  sources: [{ path: '/catalogue', digest: 'a'.repeat(64) }],
  reason: 'Authenticated catalogue has no order entry.'
}

async function withWorkflow(work: (context: ConnectorWorkflowContext) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-cart-qualification-'))
  try {
    await work({
      store: {
        readWorkflow: (taskId, origin) => readConnectorWorkflowRecord(root, taskId, origin),
        saveWorkflow: (record, revision) => saveConnectorWorkflowRecord(root, record, revision)
      },
      taskId: 'task_111111111111',
      origin: manifest.origin,
      owner: { dispatchId: 'ctx_111111111111', sessionId: 'worker-one', fence: 1 },
      current: () => true,
      requireCartQualification: true
    })
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
}

async function read(context: ConnectorWorkflowContext) {
  const record = await context.store.readWorkflow(context.taskId, context.origin)
  if (!record) {
    throw new Error('Workflow was not persisted.')
  }
  return record
}

async function observeCatalogue(context: ConnectorWorkflowContext) {
  await recordConnectorWorkflowSource({
    ...context,
    sourceUrl: `${manifest.origin}/catalogue`,
    authenticated: true
  })
  await saveConnectorWorkflowDraft({ ...context, blob: JSON.stringify(manifest) })
}

it('retains the required unknown cart through read-only drafts without changing legacy workflows', async () => {
  await withWorkflow(async (context) => {
    await observeCatalogue(context)
    const required = await read(context)
    expect(required.cartQualificationRequired).toBe(true)
    expect(connectorWorkflowStep(required, 'decouvrir', 'cart')).toMatchObject({ state: 'ready' })
    expect(connectorCartQualificationIssue(required, manifest, context.owner)).toMatchObject({
      code: 'cart-qualification-required'
    })
    await recordConnectorWorkflowObservation({ ...context, role: 'cart', state: 'unsupported' })
    expect(
      connectorCartQualificationIssue(await read(context), manifest, context.owner)
    ).toMatchObject({
      code: 'cart-qualification-required'
    })
    const legacy = { ...context, taskId: 'task_222222222222', requireCartQualification: undefined }
    await observeCatalogue(legacy)
    const retained = await read(legacy)
    expect(retained.cartQualificationRequired).toBeUndefined()
    expect(retained.roles.map(({ role }) => role).sort()).toEqual(['account', 'catalogue'])
    expect(connectorWorkflowStep(retained, 'decouvrir').state).toBe('verified')
  })
})

it('persists sourced absence or direct-send reviews and rejects a corrupted review digest', async () => {
  await withWorkflow(async (context) => {
    await observeCatalogue(context)
    const classifications: ConnectorCartReviewInput['classification'][] = ['absent', 'envoi-direct']
    for (const classification of classifications) {
      await recordConnectorCartReview(context, { ...review, classification })
      const saved = await read(context)
      expect(saved.cartQualification).toMatchObject({
        source: 'agent-review',
        classification,
        sources: [
          {
            path: '/catalogue',
            digest: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
          }
        ],
        reason: 'Authenticated catalogue has no order entry.',
        owner: { dispatchId: 'ctx_111111111111', sessionId: 'worker-one', fence: 1 }
      })
      expect(connectorWorkflowStep(saved, 'decouvrir', 'cart')).toMatchObject({
        state: 'unsupported',
        proofKind: 'native-observation'
      })
      expect(connectorCartQualificationIssue(saved, manifest, context.owner)).toBeNull()
    }
    await mutateConnectorWorkflow(context, (record) => {
      const cart = record.roles.find(({ role }) => role === 'cart')!
      cart.evidenceDigest = 'b'.repeat(64)
    })
    expect(
      connectorCartQualificationIssue(await read(context), manifest, context.owner)
    ).toMatchObject({
      code: 'cart-qualification-required'
    })
  })
})

it('rejects unobserved, stale-owner and observed-cart reviews and retires reviews on owner or cart changes', async () => {
  await withWorkflow(async (context) => {
    await observeCatalogue(context)
    await expect(
      recordConnectorCartReview(context, {
        ...review,
        sources: [{ path: '/unread', digest: 'a'.repeat(64) }]
      })
    ).rejects.toThrow('cart-review-source-unobserved')
    await expect(
      recordConnectorCartReview({ ...context, current: () => false }, review)
    ).rejects.toThrow('connector-workflow-changed')
    await recordConnectorCartReview(context, review)
    const rebound = {
      ...context,
      owner: { dispatchId: 'ctx_222222222222', sessionId: 'worker-two', fence: 2 }
    }
    expect(
      connectorCartQualificationIssue(await read(context), manifest, rebound.owner)
    ).toMatchObject({
      code: 'cart-qualification-required'
    })
    await mutateConnectorWorkflow(rebound, () => {})
    expect((await read(rebound)).cartQualification).toBeUndefined()
    expect(connectorWorkflowStep(await read(rebound), 'decouvrir', 'cart').state).toBe('ready')
    await recordConnectorCartReview(rebound, review)
    await recordConnectorWorkflowObservation({
      ...rebound,
      role: 'cart',
      state: 'verified',
      evidenceDigest: 'c'.repeat(64)
    })
    const observed = await read(rebound)
    expect(observed.cartQualification).toBeUndefined()
    expect(connectorCartQualificationIssue(observed, manifest, rebound.owner)).toMatchObject({
      code: 'observed-capability-omitted'
    })
    await expect(recordConnectorCartReview(rebound, review)).rejects.toThrow(
      'observed-cart-cannot-be-downgraded'
    )
  })
})

it('keeps uncertain restoration blocked across a review request and ownership change', async () => {
  await withWorkflow(async (context) => {
    await observeCatalogue(context)
    await recordConnectorWorkflowPhase({
      ...context,
      phase: 'recette-portail',
      state: 'waiting-user',
      diagnosticCode: 'cart-restoration-unverified'
    })
    await expect(recordConnectorCartReview(context, review)).rejects.toThrow(
      'cart-restoration-unverified'
    )
    const rebound = { ...context, owner: { ...context.owner, sessionId: 'worker-two', fence: 2 } }
    await mutateConnectorWorkflow(rebound, () => {})
    expect(connectorWorkflowStep(await read(rebound), 'recette-portail')).toMatchObject({
      state: 'waiting-user',
      diagnosticCode: 'cart-restoration-unverified'
    })
    await expect(recordConnectorCartReview(rebound, review)).rejects.toThrow(
      'cart-restoration-unverified'
    )
    expect((await read(rebound)).cartQualification).toBeUndefined()
  })
})
