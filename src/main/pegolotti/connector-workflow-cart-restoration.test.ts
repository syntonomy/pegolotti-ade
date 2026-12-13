import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type { ConnectorAuthoringInput } from './connector-authoring-validation'
import { validateConnectorAuthoring } from './connector-workflow-validation'
import {
  recordConnectorWorkflowObservation,
  recordConnectorWorkflowPhase
} from './connector-workflow-authoring'
import {
  readConnectorWorkflowRecord,
  saveConnectorWorkflowRecord
} from './connector-workflow-store'

const probe = vi.hoisted(() => ({ restored: false }))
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
            cart: { restored: probe.restored },
            restorationDiagnostic: { code: 'operation-failed' },
            diagnostic: { code: 'operation-failed' }
          }
        }
}))

it('persists uncertain cart restoration and prevents a new owner or draft from silently restarting the probe', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-workflow-restoration-'))
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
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
  })
  const store = {
    readWorkflow: (taskId: string, origin: string) =>
      readConnectorWorkflowRecord(root, taskId, origin),
    saveWorkflow: (record: Parameters<typeof saveConnectorWorkflowRecord>[1], revision: number) =>
      saveConnectorWorkflowRecord(root, record, revision)
  }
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
    scopeKey: 'fixture-restoration',
    current: () => true,
    mode: 'test',
    workflow: { store, owner }
  }
  try {
    await recordConnectorWorkflowObservation({ ...context, role: 'account', state: 'verified' })
    await recordConnectorWorkflowObservation({ ...context, role: 'catalogue', state: 'verified' })
    await recordConnectorWorkflowObservation({ ...context, role: 'orders', state: 'verified' })
    await recordConnectorWorkflowObservation({ ...context, role: 'cart', state: 'verified' })
    expect(await validateConnectorAuthoring({ ...input, phase: 'fictive' })).toMatchObject({
      success: true
    })
    const legacy = store.readWorkflow(context.taskId, manifest.origin)!
    for (const role of legacy.roles.filter(({ role }) =>
      ['cart', 'cartChange', 'orderConditions'].includes(role)
    )) {
      const discovery = role.steps.find(({ phase }) => phase === 'decouvrir')!
      Object.assign(discovery, { state: 'ready', blockedBy: [] })
      delete discovery.proofKind
    }
    store.saveWorkflow(legacy, legacy.revision)
    const normalized = store.readWorkflow(context.taskId, manifest.origin)
    expect(normalized?.steps.find(({ phase }) => phase === 'decouvrir')?.state).toBe('ready')
    expect(
      normalized?.roles
        .find(({ role }) => role === 'cart')
        ?.steps.find(({ phase }) => phase === 'construire')
    ).toMatchObject({ state: 'locked', blockedBy: ['decouvrir'] })
    expect(normalized?.fixture?.recipeProof?.source).toBe('fixture')
    await recordConnectorWorkflowObservation({ ...context, role: 'cart', state: 'verified' })
    expect(
      store
        .readWorkflow(context.taskId, manifest.origin)
        ?.steps.find(({ phase }) => phase === 'recette-fictive')?.state
    ).toBe('verified')
    input.workflow = { store, owner: { ...owner, dispatchId: 'ctx_555555555555', fence: 2 } }
    await recordConnectorWorkflowObservation({
      ...context,
      ...input.workflow,
      role: 'account',
      state: 'verified'
    })
    expect(
      store
        .readWorkflow(context.taskId, manifest.origin)
        ?.roles.find(({ role }) => role === 'cart')
        ?.steps.find(({ phase }) => phase === 'recette-portail')
    ).toMatchObject({ state: 'ready', blockedBy: [] })
    probe.restored = true
    await validateConnectorAuthoring({ ...input, phase: 'portail' })
    expect(
      store
        .readWorkflow(context.taskId, manifest.origin)
        ?.steps.find(({ phase }) => phase === 'recette-portail')
    ).toMatchObject({ state: 'needs-fix', diagnosticCode: 'operation-failed' })
    probe.restored = false
    await validateConnectorAuthoring({ ...input, phase: 'portail' })
    expect(
      store
        .readWorkflow(context.taskId, manifest.origin)
        ?.steps.find(({ phase }) => phase === 'recette-portail')
    ).toMatchObject({ state: 'waiting-user', diagnosticCode: 'cart-restoration-unverified' })
    expect(
      store
        .readWorkflow(context.taskId, manifest.origin)
        ?.roles.find(({ role }) => role === 'cart')
        ?.steps.find(({ phase }) => phase === 'recette-portail')?.state
    ).toBe('locked')
    probe.restored = true
    const rebound = {
      ...input,
      blob: JSON.stringify({ ...manifest, name: 'Revised fixture' }),
      workflow: { store, owner: { ...owner, dispatchId: 'ctx_222222222222', fence: 3 } }
    }
    expect(await validateConnectorAuthoring({ ...rebound, phase: 'portail' })).toMatchObject({
      success: false,
      report: { status: 'waiting-user', code: 'cart-restoration-unverified' }
    })
    expect(store.readWorkflow(context.taskId, manifest.origin)?.portal).toBeUndefined()
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
})

it('retains the cart uncertainty of an interrupted native phase across owner changes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-workflow-interrupted-cart-'))
  const store = {
    readWorkflow: (taskId: string, origin: string) =>
      readConnectorWorkflowRecord(root, taskId, origin),
    saveWorkflow: (record: Parameters<typeof saveConnectorWorkflowRecord>[1], revision: number) =>
      saveConnectorWorkflowRecord(root, record, revision)
  }
  const origin = 'https://supplier.example.com'
  const owner = { dispatchId: 'ctx_333333333333', sessionId: 'worker-three', fence: 3 }
  const input: ConnectorAuthoringInput = {
    blob: JSON.stringify({
      version: 1,
      name: 'Supplier',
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
    }),
    profileId: 'fixture-profile',
    request: {
      taskId: 'task_333333333333',
      runId: 'fixture-run',
      name: 'Supplier',
      origin,
      seedOrigin: origin,
      portal: `${origin}/`,
      status: 'dispatched',
      requiresPortalPreview: false
    },
    store: { activeDelivery: async () => null },
    scopeKey: 'fixture-interrupted',
    current: () => true,
    mode: 'test',
    workflow: { store, owner }
  }
  const context = { store, taskId: input.request.taskId, origin, owner, current: () => true }
  try {
    await recordConnectorWorkflowObservation({ ...context, role: 'account', state: 'verified' })
    await recordConnectorWorkflowObservation({ ...context, role: 'catalogue', state: 'verified' })
    await recordConnectorWorkflowObservation({ ...context, role: 'orders', state: 'verified' })
    await recordConnectorWorkflowObservation({ ...context, role: 'cart', state: 'verified' })
    expect(await validateConnectorAuthoring({ ...input, phase: 'fictive' })).toMatchObject({
      success: true
    })
    await recordConnectorWorkflowPhase({ ...context, phase: 'recette-portail', state: 'running' })
    const next = {
      ...input,
      workflow: { store, owner: { ...owner, dispatchId: 'ctx_444444444444', fence: 4 } }
    }
    expect(await validateConnectorAuthoring({ ...next, phase: 'portail' })).toMatchObject({
      success: false,
      report: { code: 'cart-restoration-unverified' }
    })
    expect(
      store
        .readWorkflow(context.taskId, origin)
        ?.steps.find(({ phase }) => phase === 'recette-portail')
    ).toMatchObject({ state: 'waiting-user', diagnosticCode: 'cart-restoration-unverified' })
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
})
