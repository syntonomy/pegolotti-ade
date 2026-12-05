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

export async function verifySyntheticNativeConnectorJourney(
  runtime: OrcaRuntimeService,
  directory: string,
  coordinator: PegolottiMaintenanceCoordinator,
  taskId: string
): Promise<void> {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Comptoir indépendant',
    origin: 'https://comptoir-independent.example.com',
    loginPath: '/login',
    mode: 'catalogue-read-only',
    catalogueCoverage: 'partial',
    routes: { account: '/api/account', catalogue: '/api/catalogue' },
    invoiceImport: { mode: 'manual', reason: 'Portail fictif sans factures.' },
    orderSource: 'invoice',
    checkout: { state: 'unavailable', reason: 'Portail fictif sans panier.' },
    portalPreview: { kind: 'unsupported', reason: 'Portail synthétique limité aux réponses JSON.' },
    responses: {
      account: {
        kind: 'record',
        fields: {
          id: { kind: 'get', path: ['buyer', 'id'] },
          authenticated: { kind: 'get', path: ['buyer', 'signedIn'] }
        }
      },
      catalogue: {
        kind: 'record',
        fields: {
          products: {
            kind: 'list',
            path: ['items'],
            item: {
              kind: 'record',
              fields: {
                id: { kind: 'get', path: ['sku'] },
                name: { kind: 'get', path: ['label'] },
                amountCents: { kind: 'get', path: ['cents'] },
                taxBasis: { kind: 'get', path: ['basis'] }
              }
            }
          },
          nextCursor: { kind: 'literal', value: null }
        }
      }
    },
    recipe: {
      account: { buyer: { id: 'fixture-account', signedIn: true } },
      catalogueFirst: { items: [{ sku: 'rice-5', label: 'Riz basmati', cents: 2100, basis: 'HT' }] }
    }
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
  let connectors = await openPegolottiSupplierConnectors('restaurant-a', directory)
  let service = new PegolottiService(directory, connectors.adapters, () => events.emit('change'))
  let deployment = followSupplierConnectorDeployments(directory, connectors, service, () =>
    events.emit('change')
  )
  const activation = followPegolottiConnectorActivations({
    runtime,
    store,
    coordinator: () => coordinator,
    verifyLiveRead: (_task, candidate, isCurrent) =>
      verifySupplierConnectorLiveRead('restaurant-a', candidate, isCurrent),
    onReceipt: (receipt) => events.emit('receipt', receipt)
  })
  try {
    await service.start()
    await deployment.start()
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
    expect(receipt).toMatchObject({
      status: 'activated',
      recipeProof: {
        scope: 'catalogue-read-only',
        catalogueCoverage: 'partial',
        cart: [],
        liveRead: {
          accountKey: 'c679f9e814ab854fb93ead63217d063a852d6cdd0120bd0e4bc6ef0a48f4463c'
        }
      }
    })
    const active = await store.activeDelivery(receipt.supplierId)
    expect(active).toMatchObject({ dispatchId: dispatch.id })
    activation.stop()
    deployment.stop()
    service.stop()
    connectors.close()
    disposePegolottiConnectorStorage(directory)
    connectors = await openPegolottiSupplierConnectors('restaurant-a', directory)
    service = new PegolottiService(directory, connectors.adapters, () => events.emit('change'))
    deployment = followSupplierConnectorDeployments(directory, connectors, service, () =>
      events.emit('change')
    )
    await service.start()
    await deployment.start()
    const assertCatalogue = async () => {
      const page = await service.commerce.list(receipt.supplierId, '', 0, 10)
      expect(page.state).toMatchObject({ status: 'partial', cartAvailable: false })
      expect(
        page.products.map(({ id, name, amountCents, taxBasis }) => ({
          id,
          name,
          amountCents,
          taxBasis
        }))
      ).toEqual([
        { id: 'CARROT-1', name: 'Carottes synthétiques', amountCents: 249, taxBasis: 'HT' }
      ])
    }
    await assertCatalogue()
    deployment.stop()
    service.stop()
    connectors.close()
    disposePegolottiConnectorStorage(directory)
    connectors = await openPegolottiSupplierConnectors('restaurant-a', directory)
    service = new PegolottiService(directory, connectors.adapters, () => events.emit('change'))
    deployment = followSupplierConnectorDeployments(directory, connectors, service, () =>
      events.emit('change')
    )
    await service.start()
    await deployment.start()
    await service.restoreSupplierConnection(receipt.supplierId, { refresh: true })
    await assertCatalogue()
    expect(
      await new PegolottiConnectorActivationStore(directory).activeDelivery(receipt.supplierId)
    ).toMatchObject({
      dispatchId: dispatch.id
    })
  } finally {
    activation.stop()
    deployment.stop()
    service.stop()
    connectors.close()
    disposePegolottiConnectorStorage(directory)
  }
}
