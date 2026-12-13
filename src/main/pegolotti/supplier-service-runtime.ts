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
import { supplierCatalogueRetryAt } from './supplier-catalogue-retry'
import { supplierCollectionRetryAt } from './supplier-collection-retry'
import { isPegolottiLiveSupplierId } from '../../shared/pegolotti'
import { SupplierSessionEpisodes } from './supplier-session-episodes'
import { SupplierSessionKeepAlive } from './supplier-session-keep-alive'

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
    onSupplierConnected
  } = options
  // Shared by connections, collections and promotions, so a login loss is logged once per episode.
  const episodes = options.report && new SupplierSessionEpisodes(options.report)
  const report = episodes?.report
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
  const portalBusy = (id: PegolottiSupplierId): boolean =>
    isStopped() ||
    connections.isPending(id) ||
    Boolean(collections.active(id)) ||
    commerce.isBusy(id)
  const connections = new SupplierConnections(
    storage,
    nextSupplierRun,
    (id) => {
      if (connections.status(id) === 'connected') {
        episodes?.close(id)
        // A verified session closes the earlier sign-in problems, this attempt's included.
        report?.({ succeeded: ['connection'], supplierId: id, startedAt: new Date().toISOString() })
        keepAlive.wake()
      } else if (connections.awaitsAutomaticSignIn(id)) {
        keepAlive.wake()
      }
      onSupplierChange?.(id)
    },
    report,
    onSupplierConnected
  )
  const keepAlive = new SupplierSessionKeepAlive({
    suppliers: () => suppliers,
    status: connections.status,
    verify: (adapter) => connections.verify(adapter, true),
    busy: portalBusy,
    awaitsSignIn: connections.awaitsAutomaticSignIn
  })
  const monitor = new SupplierMonitor(
    () => storage.recoverInterrupted(collections.activeIds()),
    async () => {
      const scheduledCollections = (await storage.scheduled()).filter(
        ({ id }) =>
          suppliers.some((adapter) => adapter.id === id && !adapter.connectorArchived) &&
          !migratedSchedules.has(id) &&
          !nativeSchedules.has(id) &&
          !connections.isPending(id)
      )
      const catalogues = (
        await Promise.all(
          suppliers.map(async (adapter) => {
            if (
              isStopped() ||
              adapter.connectorArchived ||
              !isPegolottiLiveSupplierId(adapter.id) ||
              !adapter.catalogue ||
              !adapter.verifyAccount ||
              !(await storage.hasBoundAccount(adapter.id))
            ) {
              return []
            }
            const nextRunAt = supplierCatalogueRetryAt(
              await commerce.catalogueImportActivity(adapter.id)
            )
            const busy =
              connections.isPending(adapter.id) ||
              Boolean(collections.active(adapter.id)) ||
              commerce.isBusy(adapter.id)
            return nextRunAt
              ? [
                  {
                    id: adapter.id,
                    nextRunAt: busy
                      ? new Date(Math.max(Date.parse(nextRunAt), Date.now() + 60_000)).toISOString()
                      : nextRunAt,
                    kind: 'catalogue' as const
                  }
                ]
              : []
          })
        )
      ).flat()
      const retries = (
        await Promise.all(
          [...nativeSchedules].map(async ([id, schedule]) => {
            if (
              isStopped() ||
              !schedule().monitoring ||
              !suppliers.some((adapter) => adapter.id === id && !adapter.connectorArchived) ||
              connections.isPending(id)
            ) {
              return []
            }
            const nextRunAt = supplierCollectionRetryAt(await storage.runHistory(id, 5))
            const busy =
              Boolean(collections.active(id)) ||
              (isPegolottiLiveSupplierId(id) && commerce.isBusy(id))
            return nextRunAt
              ? [
                  {
                    id,
                    nextRunAt: busy
                      ? new Date(Math.max(Date.parse(nextRunAt), Date.now() + 60_000)).toISOString()
                      : nextRunAt
                  }
                ]
              : []
          })
        )
      ).flat()
      return [...scheduledCollections, ...catalogues, ...retries].sort((a, b) =>
        a.nextRunAt.localeCompare(b.nextRunAt)
      )
    },
    (id, kind) => {
      if (isStopped()) {
        return Promise.resolve()
      }
      return kind === 'catalogue' && isPegolottiLiveSupplierId(id)
        ? commerce.retryImport(id)
        : collections.sync(id, 'scheduled')
    }
  )
  const commerce = new SupplierCommerce(
    storage.catalogueProducts,
    supplier,
    (adapter) => connections.verifyAttachedAccount(adapter),
    onSupplierChange,
    report,
    storage.promotions,
    (id) => collections.active(id) !== undefined,
    storage.boundAccount,
    () => {
      void monitor.reschedule()
    },
    () => !isStopped()
  )
  collections = new SupplierCollectionLifecycle({
    supplier,
    storage,
    connections,
    snapshot,
    queueInvoiceAnalysis: (id) => invoiceWorkflow.analysis.enqueue(id),
    refreshCatalogue: async (adapter, accountKey, runId) => {
      if (!isStopped()) {
        await commerce.refreshCatalogue(adapter, accountKey, runId)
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
    busy: portalBusy,
    analyzing: (id) => invoiceWorkflow.analysis.isBusy(id),
    afterReplacement: async (id, archived, replacement) => {
      connections.resetAdapter(id)
      await commerce.onConnectorReplaced(id, { ...replacement, archived })
      if (archived) {
        report?.({
          succeeded: [],
          supplierId: id,
          startedAt: new Date().toISOString(),
          retired: true
        })
      } else {
        invoiceWorkflow.analysis.enqueue(id)
      }
    },
    afterReactivation: (adapter) => invoiceWorkflow.analysis.enqueue(adapter.id),
    reschedule: () => monitor.reschedule()
  })
  const startedAt = new Date().toISOString()
  const ready = storage.ready.then(async ({ historicalSuppliers, nativeSchedulers }) => {
    await collections.metroInvoiceBackfill.ready
    suppliers.push(...historicalSuppliers)
    for (const id of nativeSchedulers) {
      migratedSchedules.add(id)
    }
    // Opened stores end earlier startup failures; a failure later in this start reopens its own.
    report?.({ succeeded: ['startup'], startedAt })
  })
  return {
    connections,
    keepAlive,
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
