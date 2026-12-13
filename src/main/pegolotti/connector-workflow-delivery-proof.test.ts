import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { validateConnectorAuthoring } from './connector-workflow-validation'
import { recordConnectorWorkflowObservation } from './connector-workflow-authoring'
import { connectorAuthoringTestReceipts } from './connector-workflow-fixtures'
import {
  readConnectorWorkflowRecord,
  saveConnectorWorkflowRecord
} from './connector-workflow-store'

const portal = vi.hoisted(() => ({
  catalogueAvailable: true,
  account: 'fixture-account',
  beforeAccount: async () => {}
}))
vi.mock('./connector-portal-onboarding', () => ({ getConnectorPortalDiscovery: () => undefined }))
vi.mock('./supplier-connectors', () => ({
  verifySupplierConnectorLiveRead: async () => {
    if (!portal.catalogueAvailable) {
      throw new Error('The catalogue is temporarily unavailable.')
    }
    return {
      accountKey: 'fixture-account',
      cartRead: true,
      catalogueRead: {
        complete: true,
        pages: 3,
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
vi.mock('./connector-activation-account', () => ({
  verifySupplierConnectorAccount: async () => {
    await portal.beforeAccount()
    return portal.account
  }
}))
vi.mock('./connector-live-cart-probe', () => ({
  probeConnectorLiveCart: async () => ({
    operations: ['read', 'add', 'set-quantity', 'remove'],
    restored: true,
    accountKey: 'fixture-account'
  })
}))

function deferred() {
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  return { pending, release }
}

async function verifiedWorkflow(minimumCheckout: boolean | 'supported' = false) {
  portal.catalogueAvailable = true
  portal.account = 'fixture-account'
  portal.beforeAccount = async () => {}
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-delivery-proof-'))
  const store = {
    readWorkflow: (taskId: string, origin: string) =>
      readConnectorWorkflowRecord(root, taskId, origin),
    saveWorkflow: (record: Parameters<typeof saveConnectorWorkflowRecord>[1], revision: number) =>
      saveConnectorWorkflowRecord(root, record, revision)
  }
  const owner = { dispatchId: 'ctx_111111111111', sessionId: 'worker-one', fence: 1 }
  const taskId = 'task_111111111111'
  const origin = 'https://supplier.example.com'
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
    orderSource: 'portal',
    ...(minimumCheckout === 'supported'
      ? { checkout: { state: 'supported', reviewPath: '/review' } }
      : minimumCheckout && {
          checkout: { state: 'unavailable', reason: 'Le panier initial est sous le minimum.' },
          orderRequirements: [
            {
              id: 'minimum',
              kind: 'minimum-amount',
              scope: { kind: 'cart' },
              minimumCents: 30000,
              currency: 'EUR',
              taxBasis: 'HT',
              sourceUrl: `${origin}/cart`
            }
          ]
        })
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
    scopeKey: 'fixture-persisted-delivery-proof',
    current: () => true,
    mode: 'test' as const,
    workflow: { store, owner }
  }
  try {
    for (const role of ['account', 'catalogue', 'orders', 'cart'] as const) {
      await recordConnectorWorkflowObservation({
        store,
        taskId,
        origin,
        owner,
        current: input.current,
        role,
        state: 'verified'
      })
    }
    expect(await validateConnectorAuthoring({ ...input, phase: 'fictive' })).toMatchObject({
      success: true
    })
    expect(
      await validateConnectorAuthoring({ ...input, phase: 'portail', liveCart: true })
    ).toMatchObject({ success: true })
    connectorAuthoringTestReceipts.clear()
    portal.catalogueAvailable = false
    return { input, root, read: () => store.readWorkflow(taskId, origin) }
  } catch (error) {
    rmSync(root, { force: true, recursive: true })
    throw error
  }
}

it('delivers fresh persisted proof after worker cache loss while retaining the stage lock and original expiry', async () => {
  vi.useFakeTimers({ now: 1_000_000, toFake: ['Date'] })
  const fixture = await verifiedWorkflow()
  const entered = deferred()
  const held = deferred()
  let delivering: ReturnType<typeof validateConnectorAuthoring> | undefined
  try {
    vi.setSystemTime(1_060_000)
    expect(await validateConnectorAuthoring({ ...fixture.input, mode: 'delivery' })).toMatchObject({
      success: true,
      report: { status: 'validated' }
    })
    portal.beforeAccount = async () => {
      entered.release()
      await held.pending
    }
    delivering = validateConnectorAuthoring({ ...fixture.input, mode: 'delivery' })
    await entered.pending
    expect(await validateConnectorAuthoring({ ...fixture.input, mode: 'delivery' })).toMatchObject({
      success: false,
      report: { code: 'connector-workflow-unavailable' }
    })
    held.release()
    expect(await delivering).toMatchObject({
      success: true,
      report: {
        status: 'validated',
        portal: { catalogue: { complete: true, pages: 3, products: 2 } }
      }
    })
    expect(fixture.read()?.portal?.verifiedAt).toBe(1_000_000)
    vi.setSystemTime(1_300_000)
    expect(await validateConnectorAuthoring({ ...fixture.input, mode: 'delivery' })).toMatchObject({
      success: false,
      report: { code: 'portal-read-failed' }
    })
  } finally {
    held.release()
    await delivering
    vi.useRealTimers()
    rmSync(fixture.root, { force: true, recursive: true })
  }
})

it('rejects delivery when the current account differs from the persisted native recipe', async () => {
  const fixture = await verifiedWorkflow()
  try {
    portal.account = 'other-account'
    expect(await validateConnectorAuthoring({ ...fixture.input, mode: 'delivery' })).toMatchObject({
      success: false,
      report: { code: 'portal-read-failed', diagnostic: { code: 'login-required' } }
    })
    expect(fixture.read()?.portal).toBeUndefined()
  } finally {
    rmSync(fixture.root, { force: true, recursive: true })
  }
})

it('requires checkout qualification when an older restored receipt only observed a blocked minimum', async () => {
  const fixture = await verifiedWorkflow(true)
  try {
    expect(await validateConnectorAuthoring({ ...fixture.input, mode: 'delivery' })).toMatchObject({
      success: false,
      report: { code: 'checkout-qualification-required' }
    })
  } finally {
    rmSync(fixture.root, { force: true, recursive: true })
  }
})

it.each(['legacy', 'verified', 'mismatch'] as const)(
  'checks the persisted supported review before delivery: %s',
  async (receipt) => {
    const fixture = await verifiedWorkflow('supported')
    try {
      if (receipt !== 'legacy') {
        const record = fixture.read()!
        record.fixture!.recipeProof!.liveRead!.checkout = {
          eligible: true,
          reviewObserved: true,
          reviewVerified: true,
          reviewPath: receipt === 'verified' ? '/review' : '/other-review',
          finalNotCommitted: true,
          blockingRequirements: []
        }
        fixture.input.workflow.store.saveWorkflow(record, record.revision)
      }
      const delivery = await validateConnectorAuthoring({ ...fixture.input, mode: 'delivery' })
      if (receipt === 'verified') {
        expect(delivery).toMatchObject({ success: true, report: { status: 'validated' } })
      } else {
        expect(delivery).toMatchObject({
          success: false,
          report: { code: 'live-cart-test-required' }
        })
      }
    } finally {
      rmSync(fixture.root, { force: true, recursive: true })
    }
  }
)
