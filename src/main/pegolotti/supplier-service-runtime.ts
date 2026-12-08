import type {
  PegolottiSnapshot,
  PegolottiSupplier,
  PegolottiSupplierId
} from '../../shared/pegolotti'
import type { SupplierStorage } from './database-worker/supplier-storage-client'
import type { PegolottiLogReporter } from './pegolotti-logs'
import type { SupplierAdapter } from './supplier-adapter'
import { supplierAdapterLifecycle } from './supplier-adapter-lifecycle'
import { nextSupplierRun, SupplierCollectionLifecycle } from './supplier-collection-lifecycle'
import { SupplierCommerce } from './supplier-commerce'
import { SupplierConnections } from './supplier-connection'
import type { supplierInvoiceWorkflow } from './supplier-invoice-review'
import { SupplierMonitor } from './supplier-monitor'
import { SupplierOnboarding } from './supplier-onboarding'

export type SupplierDeadline = Pick<PegolottiSupplier, 'monitoring' | 'nextRunAt'>

type SupplierRuntimeOptions = {
  storage: SupplierStorage
  suppliers: SupplierAdapter[]
  supplier: (id: PegolottiSupplierId) => SupplierAdapter
  isStopped: () => boolean
  snapshot: () => Promise<PegolottiSnapshot>
  invoiceWorkflow: ReturnType<typeof supplierInvoiceWorkflow>
  onSupplierChange?: (id: PegolottiSupplierId) => void
  onSupplierConnected?: (id: PegolottiSupplierId) => Promise<void>
  report?: PegolottiLogReporter
}

export function createSupplierServiceRuntime(options: SupplierRuntimeOptions) {
  const {
    storage,
    suppliers,
    supplier: registeredSupplier,
    isStopped,
    snapshot,
    invoiceWorkflow,
    onSupplierChange,
    onSupplierConnected,
    report
  } = options
  const nativeSchedules = new Map<PegolottiSupplierId, () => SupplierDeadline>()
  const migratedSchedules = new Set<PegolottiSupplierId>()
  let collections: SupplierCollectionLifecycle
  let adapters: ReturnType<typeof supplierAdapterLifecycle>
  const supplier = (id: PegolottiSupplierId): SupplierAdapter => {
    if (adapters.isChangingSupplier(id)) {
      throw new Error('Ce connecteur est en cours de redéploiement.')
    }
    return registeredSupplier(id)
  }
  const connections = new SupplierConnections(
    storage,
    nextSupplierRun,
    onSupplierChange,
    report,
    onSupplierConnected
  )
  const monitor = new SupplierMonitor(
    () => storage.recoverInterrupted(collections.activeIds()),
    async () =>
      (await storage.scheduled()).filter(
        ({ id }) =>
          suppliers.some((adapter) => adapter.id === id && !adapter.connectorArchived) &&
          !migratedSchedules.has(id) &&
          !nativeSchedules.has(id) &&
          !connections.isPending(id)
      ),
    (id) => collections.sync(id, 'scheduled')
  )
  const commerce = new SupplierCommerce(
    storage.catalogueProducts,
    supplier,
    (adapter) => connections.verifyAttachedAccount(adapter),
    onSupplierChange,
    report,
    storage.promotions,
    (id) => collections.active(id) !== undefined,
    storage.boundAccount
  )
  collections = new SupplierCollectionLifecycle({
    supplier,
    storage,
    connections,
    snapshot,
    queueInvoiceAnalysis: (id) => invoiceWorkflow.analysis.enqueue(id),
    refreshCatalogue: async (adapter, accountKey) => {
      if (!isStopped()) {
        await commerce.refreshCatalogue(adapter, accountKey)
      }
    },
    commerceBusy: (id) => commerce.cartRunning(id) || commerce.promotions?.isRunning(id),
    canResumeDocuments: (id) => adapters.canReplaceSupplier(id),
    monitor,
    onSupplierChange,
    report
  })
  const onboarding = new SupplierOnboarding(
    connections,
    collections,
    commerce,
    snapshot,
    (adapter) =>
      !isStopped() && suppliers.includes(adapter) && !adapters.isChangingSupplier(adapter.id)
  )
  adapters = supplierAdapterLifecycle({
    adapters: () => suppliers,
    persist: (adapter) => storage.setSupplierIdentity(adapter),
    busy: (id) =>
      isStopped() ||
      connections.isPending(id) ||
      Boolean(collections.active(id)) ||
      commerce.isBusy(id),
    analyzing: (id) => invoiceWorkflow.analysis.isBusy(id),
    afterReplacement: async (id, archived, replacement) => {
      connections.resetAdapter(id)
      await commerce.onConnectorReplaced(id, { ...replacement, archived })
      if (!archived) {
        invoiceWorkflow.analysis.enqueue(id)
      }
    },
    afterReactivation: (adapter) => invoiceWorkflow.analysis.enqueue(adapter.id),
    reschedule: () => monitor.reschedule()
  })
  const ready = storage.ready.then(async ({ historicalSuppliers, nativeSchedulers }) => {
    await collections.metroInvoiceBackfill.ready
    suppliers.push(...historicalSuppliers)
    for (const id of nativeSchedulers) {
      migratedSchedules.add(id)
    }
  })
  return {
    connections,
    monitor,
    commerce,
    collections,
    onboarding,
    adapters,
    nativeSchedules,
    migratedSchedules,
    ready
  }
}

export type SupplierServiceRuntime = ReturnType<typeof createSupplierServiceRuntime>
