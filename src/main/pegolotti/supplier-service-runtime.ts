import type {
  PegolottiLiveSupplierId,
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
import type { SupplierDeferredPass } from './supplier-invoice-download-cadence'
import { SupplierOnboarding } from './supplier-onboarding'
import { supplierCatalogueRetryAt } from './supplier-catalogue-retry'
import { supplierCollectionRetryAt } from './supplier-collection-retry'
import { isPegolottiLiveSupplierId } from '../../shared/pegolotti'
import { SupplierSessionEpisodes } from './supplier-session-episodes'
import { SupplierSessionKeepAlive } from './supplier-session-keep-alive'

export type SupplierDeadline = Pick<PegolottiSupplier, 'monitoring' | 'nextRunAt'>
type DeferredRead = Pick<SupplierDeferredPass, 'dueAt'> & Partial<SupplierDeferredPass>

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
      const [scheduled, deferredPasses] = await Promise.all([
        storage.scheduled(),
        storage.invoiceDownloads.deferredPasses()
      ])
      const scheduledCollections = scheduled.filter(
        ({ id }) =>
          suppliers.some((adapter) => adapter.id === id && !adapter.connectorArchived) &&
          !migratedSchedules.has(id) &&
          !nativeSchedules.has(id) &&
          !connections.isPending(id)
      )
      const liveDeadlines = async (
        kind: 'catalogue' | 'resume',
        applies: (adapter: SupplierAdapter) => unknown,
        dueAt: (id: PegolottiLiveSupplierId) => Promise<DeferredRead | null> | DeferredRead | null
      ) =>
        (
          await Promise.all(
            suppliers.map(async (adapter) => {
              const { id } = adapter
              if (
                isStopped() ||
                adapter.connectorArchived ||
                !isPegolottiLiveSupplierId(id) ||
                !applies(adapter)
              ) {
                return []
              }
              let due: DeferredRead | null
              try {
                due = await dueAt(id)
                due &&= (await storage.hasBoundAccount(id)) ? due : null
              } catch (error) {
                // One unreadable supplier must not stop the monitor for the others: check it again later.
                console.warn(`[Pegolotti] Supplier ${kind} deadline unavailable for ${id}`, error)
                return [{ id, nextRunAt: new Date(Date.now() + 60_000).toISOString(), kind }]
              }
              const busy =
                connections.isPending(id) || Boolean(collections.active(id)) || commerce.isBusy(id)
              return due
                ? [
                    {
                      id,
                      nextRunAt: busy
                        ? new Date(
                            Math.max(Date.parse(due.dueAt), Date.now() + 60_000)
                          ).toISOString()
                        : due.dueAt,
                      kind,
                      operation: due.operation
                    }
                  ]
                : []
            })
          )
        ).flat()
      const catalogues = await liveDeadlines(
        'catalogue',
        (adapter) => adapter.catalogue && adapter.verifyAccount,
        async (id) => {
          const dueAt = supplierCatalogueRetryAt(await commerce.catalogueImportActivity(id))
          return dueAt ? { dueAt } : null
        }
      )
      // A pass the portal paused, or the app closed, resumes its own read even with monitoring off.
      const pending = new Map(deferredPasses ?? [])
      const interruptedPasses = await liveDeadlines(
        'resume',
        (adapter) => pending.has(adapter.id) && (adapter.collect || adapter.collectDocuments),
        (id) => pending.get(id) ?? null
      )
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
            const retryAt = supplierCollectionRetryAt(await storage.runHistory(id, 5))
            // A retry never comes before the portal's own wait recorded on the resume marker.
            const resumeAt = pending.get(id)?.dueAt
            const nextRunAt = retryAt && resumeAt && resumeAt > retryAt ? resumeAt : retryAt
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
      // Unreadable markers are read again within a minute.
      const nextRunAt = new Date(Date.now() + 60_000).toISOString()
      const recheck = deferredPasses ? [] : [{ id: '', nextRunAt, kind: 'resume' as const }]
      return [
        ...scheduledCollections,
        ...catalogues,
        ...interruptedPasses,
        ...retries,
        ...recheck
      ].sort((a, b) => a.nextRunAt.localeCompare(b.nextRunAt))
    },
    (id, kind, operation) => {
      // A resume deadline without an operation only rechecks a supplier whose marker was unreadable.
      if (isStopped() || (kind === 'resume' && !operation)) {
        return Promise.resolve()
      }
      if (kind === 'catalogue' && isPegolottiLiveSupplierId(id)) {
        return commerce.retryImport(id)
      }
      return collections.sync(
        id,
        'scheduled',
        operation && operation !== 'collection' ? { documentOperation: operation } : {}
      )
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
    () => !isStopped(),
    storage.invoiceDownloads.portalWaits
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
