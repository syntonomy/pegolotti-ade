import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { validateConnectorAuthoring } from './connector-workflow-validation'
import { recordConnectorWorkflowObservation } from './connector-workflow-authoring'
import {
  readConnectorWorkflowRecord,
  saveConnectorWorkflowRecord
} from './connector-workflow-store'
import { connectorRecoveryDecision } from './connector-workflow-recovery-policy'

const fixtureNow = 1_800_000_000_000
beforeEach(() => {
  vi.useFakeTimers({ now: fixtureNow, toFake: ['Date'] })
})
afterEach(() => vi.useRealTimers())

const boundary = vi.hoisted(() => ({
  stage: 'none',
  entered: () => {},
  pending: Promise.resolve()
}))
vi.mock('./connector-portal-onboarding', () => ({ getConnectorPortalDiscovery: () => undefined }))
vi.mock('./connector-activation-account', () => ({
  verifySupplierConnectorAccount: async () => 'fixture-account'
}))
vi.mock('./supplier-connectors', () => ({
  verifySupplierConnectorLiveRead: async () => {
    if (boundary.stage === 'catalogue') {
      boundary.entered()
      await boundary.pending
    }
    return {
      accountKey: 'fixture-account',
      cartRead: true,
      catalogueRead: {
        complete: true,
        pages: 1,
        products: 2,
        pricedProducts: 2,
        imageUrls: 0,
        minimums: 2,
        quantitySteps: 2,
        stockEvidence: 0
      },
      ordersRead: { listed: 0, detailed: 0, lines: 0, sampled: true }
    }
  }
}))
vi.mock('./connector-live-cart-probe', () => ({
  probeConnectorLiveCart: async () => {
    if (boundary.stage === 'probe') {
      boundary.entered()
      await boundary.pending
    }
    return { operations: ['read'], restored: true, accountKey: 'fixture-account' }
  }
}))

function deferred() {
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  return { pending, release }
}

async function interruptAt(stage: 'catalogue' | 'probe', alreadyValidated = false) {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-probe-interruption-'))
  const store = {
    readWorkflow: (taskId: string, origin: string) =>
      readConnectorWorkflowRecord(root, taskId, origin),
    saveWorkflow: (record: Parameters<typeof saveConnectorWorkflowRecord>[1], revision: number) =>
      saveConnectorWorkflowRecord(root, record, revision)
  }
  const owner = { dispatchId: 'ctx_111111111111', sessionId: 'worker-one', fence: 1 }
  const origin = 'https://supplier.example.com'
  const taskId = 'task_111111111111'
  const manifest = {
    version: 1,
    name: 'Fixture supplier',
    origin,
    loginPath: '/login',
    routes: {
      account: '/account',
      catalogue: '/catalogue',
      orders: '/orders',
      cart: '/cart',
      cartMutation: '/cart/lines'
    },
    invoiceImport: { mode: 'manual', reason: 'No invoice area in this fixture.' },
    orderSource: 'portal'
  }
  const input = {
    blob: JSON.stringify(manifest),
    profileId: 'fixture-profile',
    request: {
      runId: 'fixture-run',
      taskId,
      status: 'dispatched' as const,
      name: manifest.name,
      origin,
      seedOrigin: origin,
      portal: `${origin}/`,
      requiresPortalPreview: false
    },
    store: { activeDelivery: async () => null },
    scopeKey: `interrupted-${stage}`,
    current: () => true,
    mode: 'test' as const,
    workflow: { store, owner }
  }
  const entered = deferred()
  const held = deferred()
  let oldCurrent = true
  let running: ReturnType<typeof validateConnectorAuthoring> | undefined
  try {
    for (const role of ['account', 'catalogue', 'orders', 'cart'] as const) {
      await recordConnectorWorkflowObservation({
        store,
        taskId,
        origin,
        owner,
        current: () => true,
        role,
        state: 'verified'
      })
    }
    expect(
      await validateConnectorAuthoring({ ...input, phase: 'fictive', liveCart: true })
    ).toMatchObject({
      success: true,
      report: {
        workflow: {
          steps: expect.arrayContaining([
            { phase: 'recette-portail', state: 'ready', blockedBy: [] }
          ])
        }
      }
    })
    if (alreadyValidated) {
      expect(
        await validateConnectorAuthoring({ ...input, phase: 'portail', liveCart: true })
      ).toMatchObject({
        success: true,
        report: { status: 'validated' }
      })
      expect(await validateConnectorAuthoring({ ...input, mode: 'delivery' })).toMatchObject({
        success: true,
        report: { status: 'validated' }
      })
    }
    boundary.stage = stage
    boundary.entered = entered.release
    boundary.pending = held.pending
    running = validateConnectorAuthoring({
      ...input,
      current: () => oldCurrent,
      phase: 'portail',
      liveCart: true
    })
    await entered.pending
    const recovery = connectorRecoveryDecision(
      store.readWorkflow(taskId, origin)!,
      {
        state: 'settled',
        key: 'interrupted-validation'
      },
      fixtureNow
    )
    oldCurrent = false
    boundary.stage = 'none'
    const validation = await validateConnectorAuthoring({
      ...input,
      phase: 'portail',
      liveCart: true,
      workflow: {
        store,
        owner: { dispatchId: 'ctx_222222222222', sessionId: 'worker-two', fence: 2 }
      }
    })
    return { validation, recovery }
  } finally {
    oldCurrent = false
    held.release()
    await running
    boundary.stage = 'none'
    rmSync(root, { force: true, recursive: true })
  }
}

it('resumes an interrupted authenticated catalogue read and validates the later native cart probe', async () => {
  expect(await interruptAt('catalogue')).toMatchObject({
    recovery: 'resume',
    validation: { success: true, report: { status: 'validated' } }
  })
})

it('requires confirmed restoration after an owner change while the native cart probe is in progress', async () => {
  expect(await interruptAt('probe')).toMatchObject({
    recovery: 'waiting-user',
    validation: {
      success: false,
      report: {
        status: 'waiting-user',
        code: 'cart-restoration-unverified',
        blockedBy: ['recette-portail']
      }
    }
  })
})

it('keeps a second interrupted probe uncertain despite an earlier successful recipe on the same owner', async () => {
  expect(await interruptAt('probe', true)).toMatchObject({
    recovery: 'waiting-user',
    validation: { success: false, report: { code: 'cart-restoration-unverified' } }
  })
})
