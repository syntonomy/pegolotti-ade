import { once, EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import {
  createOrcaSessionId,
  formatOrcaSessionAddress,
  isOrcaSessionId
} from '../../shared/agent-session/identity/orca-session-address'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { PegolottiService } from './index'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PegolottiMaintenanceCoordinator } from './incident-orchestration'
import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import {
  PegolottiConnectorActivationStore,
  disposePegolottiConnectorStorage
} from './database-worker/connector-storage-client'
import { followPegolottiConnectorActivations } from './connector-candidate-activation'
import { runPegolottiConnectorRecipe } from './connector-recipe'
import {
  openPegolottiSupplierConnectors,
  verifySupplierConnectorLiveRead
} from './supplier-connectors'
import { followSupplierConnectorDeployments } from './supplier-connector-deployments'
import type { Store } from '../persistence/loading-store/store'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { bindNativeSupplierSchedules } from './supplier-automation'
import { provisionSupplierConnectionSchedules } from './supplier-connection-schedules'

export async function verifySyntheticNativeConnectorJourney(
  runtime: OrcaRuntimeService,
  directory: string,
  coordinator: PegolottiMaintenanceCoordinator,
  taskId: string,
  profile: Store
): Promise<void> {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Comptoir indépendant',
    origin: 'https://comptoir-independent.example.com',
    loginPath: '/login',
    routes: {
      account: '/api/account',
      catalogue: '/api/catalogue',
      orders: '/api/orders',
      cart: '/api/cart',
      cartMutation: '/api/cart/lines'
    },
    invoiceImport: { mode: 'manual', reason: 'Factures envoyées par e-mail.' },
    orderSource: 'portal',
    checkout: { state: 'unavailable', reason: 'Portail fictif sans paiement.' },
    portalPreview: { kind: 'unsupported', reason: 'Portail synthétique limité aux réponses JSON.' }
  })
  const db = runtime.getOrchestrationDb()
  const workerId = createOrcaSessionId(randomUUID)
  if (!isOrcaSessionId(coordinator.sessionId)) {
    throw new Error('The native coordinator must have an Orca session identity.')
  }
  const { dispatch } = db.createStartingWorkerDispatch({
    taskId,
    creator: { kind: 'session', orcaSessionId: coordinator.sessionId },
    maxDepth: 8,
    startOptions: { worktree: `id:${coordinator.workspaceId}`, agent: 'codex', setup: 'skip' }
  })
  db.prepareStartingWorkerAuthority({
    dispatchId: dispatch.id,
    handle: formatOrcaSessionAddress(workerId),
    paneKey: null,
    processIncarnation: null,
    worktreeId: coordinator.workspaceId,
    setupState: 'not_applicable',
    effects: []
  })
  db.markWorkerDispatchReady(dispatch.id)
  const store = new PegolottiConnectorActivationStore(directory)
  const events = new EventEmitter()
  const open = async () => {
    const connectors = await openPegolottiSupplierConnectors('restaurant-a', directory)
    const service: PegolottiService = new PegolottiService(
      directory,
      connectors.adapters,
      () => events.emit('change'),
      undefined,
      (supplierId) =>
        provisionSupplierConnectionSchedules({
          store: profile,
          lease,
          supplierId,
          connectors: () => new PegolottiConnectorActivationStore(directory),
          isLeaseCurrent: () => true,
          onChanged: () => {}
        })
    )
    const lease = { service, updatingSchedules: new Set<PegolottiLiveSupplierId>() }
    await service.ready
    await bindNativeSupplierSchedules(service, profile)
    const deployment = followSupplierConnectorDeployments(directory, connectors, service, () =>
      events.emit('change')
    )
    await service.start()
    await deployment.start()
    return {
      service,
      close() {
        deployment.stop()
        service.stop()
        connectors.close()
        disposePegolottiConnectorStorage(directory)
      }
    }
  }
  let opened = await open()
  const activation = followPegolottiConnectorActivations({
    runtime,
    store,
    coordinator: () => coordinator,
    verifyLiveRead: (_task, candidate, isCurrent) =>
      verifySupplierConnectorLiveRead('restaurant-a', candidate, isCurrent),
    onReceipt: (receipt) => events.emit('receipt', receipt)
  })
  try {
    await runPegolottiConnectorRecipe(manifest)
    await store.stageNativeCandidate({
      taskId,
      dispatchId: dispatch.id,
      sessionId: workerId,
      blob: JSON.stringify(manifest)
    })
    const accepted = once(events, 'receipt', { signal: AbortSignal.timeout(45_000) })
    db.settleWorkerReport({
      taskId,
      dispatchId: dispatch.id,
      outcome: 'succeeded',
      result: 'Livraison synthétique.'
    })
    const receipt: PegolottiConnectorReceipt = (await accepted)[0]
    if (receipt.status === 'rejected') {
      throw new Error(`synthetic_activation_${receipt.reason}`)
    }
    const { supplierId } = receipt
    expect(receipt).toMatchObject({
      status: 'activated',
      recipeProof: {
        orders: 'portal',
        invoices: { mode: 'manual' },
        liveRead: {
          accountKey: 'c679f9e814ab854fb93ead63217d063a852d6cdd0120bd0e4bc6ef0a48f4463c',
          catalogueRead: { complete: true, pricedProducts: 1, minimums: 1, quantitySteps: 1 },
          ordersRead: { listed: 1, detailed: 1, lines: 1 }
        }
      }
    })
    expect(await store.activeDelivery(supplierId)).toMatchObject({ dispatchId: dispatch.id })
    activation.stop()
    opened.close()
    opened = await open()
    await verifySyntheticImport(opened.service, supplierId)
    opened.close()
    opened = await open()
    await opened.service.restoreSupplierConnection(supplierId, { refresh: true })
    await verifySyntheticImport(opened.service, supplierId)
    expect(
      await new PegolottiConnectorActivationStore(directory).activeDelivery(supplierId)
    ).toMatchObject({ dispatchId: dispatch.id })
  } finally {
    activation.stop()
    opened.close()
  }
}

/** The business result of a creation: priced and constrained products, orders, and a next collection. */
async function verifySyntheticImport(service: PegolottiService, supplierId: string) {
  const page = await service.commerce.list(supplierId, '', 0, 10)
  expect(page.state).toMatchObject({ status: 'complete', cartAvailable: true })
  expect(page.products).toEqual([
    expect.objectContaining({
      id: 'CARROT-1',
      reference: 'CARROT-1',
      name: 'Carottes synthétiques',
      amountCents: 249,
      taxBasis: 'HT',
      minQuantity: 4,
      quantityStep: 2
    })
  ])
  expect(
    (await service.priceHistory(supplierId, 'CARROT-1')).map(
      ({ revision, amountCents, taxBasis }) => ({ revision, amountCents, taxBasis })
    )
  ).toEqual([{ revision: 1, amountCents: 249, taxBasis: 'HT' }])
  const { orders, suppliers } = await service.snapshot()
  expect(orders?.filter((order) => order.supplierId === supplierId)).toMatchObject([
    {
      id: 'CMD-71',
      orderedOn: '2026-12-01',
      totalCents: 996,
      source: 'portal',
      lines: [
        {
          reference: 'CARROT-1',
          quantity: 4,
          unitPriceCents: 249,
          catalogueMatch: { status: 'matched', productId: 'CARROT-1' }
        }
      ]
    }
  ])
  const supplier = suppliers.find(({ id }) => id === supplierId)
  expect(supplier).toMatchObject({
    status: 'done',
    lastSyncedAt: '2027-01-15T08:00:00.000Z',
    invoiceImport: 'manual',
    invoiceImportReason: 'Factures envoyées par e-mail.',
    monitoring: true
  })
  // Why a window: the daily collection runs at 08:mm in the host's local time zone.
  const nextRunAt = supplier?.nextRunAt ?? ''
  expect(nextRunAt > '2027-01-15T08:00:00.000Z' && nextRunAt <= '2027-01-16T08:00:00.000Z').toBe(
    true
  )
}
