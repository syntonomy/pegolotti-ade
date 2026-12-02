import { randomUUID } from 'node:crypto'
import type { MetroBackfillInterval } from '../../shared/pegolotti-metro-invoice-backfill'
import {
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId,
  type PegolottiSnapshot,
  type PegolottiSupplierId,
  type PegolottiSupplierRun
} from '../../shared/pegolotti'
import { collectSupplierRun, type SupplierInvoiceBackfillResult } from './supplier-collection'
import type { SupplierAdapter, SupplierDocumentOperation } from './supplier-adapter'
import type { SupplierMonitor } from './supplier-monitor'
import { MetroInvoiceBackfill } from './metro-invoice-backfill'
import type { SupplierDocumentRecoveryWait } from './supplier-document-recovery-state'
import type { PegolottiSupplierWorkKind } from '../../shared/pegolotti-supplier-collection-activity'

export const nextSupplierRun = (): string =>
  new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()

type CollectionServices = Pick<
  Parameters<typeof collectSupplierRun>[0],
  | 'storage'
  | 'connections'
  | 'queueInvoiceAnalysis'
  | 'refreshStock'
  | 'onSupplierChange'
  | 'report'
> & {
  supplier: (id: PegolottiSupplierId) => SupplierAdapter
  snapshot: () => Promise<PegolottiSnapshot>
  monitor: SupplierMonitor
  promotionsRunning: (id: PegolottiLiveSupplierId) => boolean | undefined
  canResumeDocuments: (id: PegolottiLiveSupplierId) => boolean
}

type CollectionOptions = Pick<
  Parameters<typeof collectSupplierRun>[0],
  | 'verifiedAccount'
  | 'firstOnly'
  | 'runId'
  | 'documentOperation'
  | 'documentRecovery'
  | 'invoiceBackfill'
> & { onInvoiceBackfillResult?: (result: SupplierInvoiceBackfillResult) => void }

export class SupplierCollectionLifecycle {
  private readonly running = new Map<
    PegolottiSupplierId,
    {
      id: string
      kind: PegolottiSupplierWorkKind
      startedAt: number
      job: Promise<PegolottiSnapshot>
    }
  >()
  readonly metroInvoiceBackfill: MetroInvoiceBackfill

  constructor(private readonly services: CollectionServices) {
    const { storage } = services
    this.metroInvoiceBackfill = new MetroInvoiceBackfill(
      storage.metroInvoiceBackfill,
      (intervalSeconds) => storage.invoiceDownloads.readMetroBackfill(intervalSeconds),
      () => this.canStartMetroInvoiceBackfill(),
      (jobId, intervalSeconds) => this.runMetroInvoiceBackfill(jobId, intervalSeconds),
      () => services.onSupplierChange?.('metro')
    )
  }

  start(): void {
    this.services.monitor.start()
    this.metroInvoiceBackfill.activate()
  }

  stop(): void {
    this.metroInvoiceBackfill.stop()
    this.services.monitor.stop()
  }

  activeIds(): Set<PegolottiSupplierId> {
    return new Set(this.running.keys())
  }

  active(supplierId: PegolottiSupplierId): Promise<PegolottiSnapshot> | undefined {
    return this.running.get(supplierId)?.job
  }

  readonly activeWork = (supplierId: PegolottiSupplierId) => this.running.get(supplierId)

  readonly resumeDocuments = async (
    supplierId: PegolottiLiveSupplierId,
    runId: string,
    documentOperation: SupplierDocumentOperation
  ): Promise<'retry' | 'settled' | SupplierDocumentRecoveryWait> => {
    const { storage, supplier, connections, canResumeDocuments } = this.services
    if (!canResumeDocuments(supplierId)) {
      return 'retry'
    }
    const adapter = supplier(supplierId)
    const supportsOperation =
      documentOperation === 'invoice-list'
        ? adapter.invoiceImport === 'portal'
        : adapter.orderSource === 'portal'
    if (!supportsOperation || !adapter.collectDocuments || !storage.hasBoundAccount(supplierId)) {
      return 'settled'
    }
    const previous = storage.run(supplierId, runId)
    const recorded = storage.documentRecovery(supplierId, runId, documentOperation)
    const attemptId = previous?.status === 'interrupted' && !recorded ? `${runId}-restart` : runId
    const wait = (
      attemptId === runId
        ? recorded
        : storage.documentRecovery(supplierId, attemptId, documentOperation)
    )?.wait
    if (wait?.kind === 'login' && connections.read(supplierId).connectionStatus !== 'connected') {
      return wait
    }
    if (wait?.kind === 'until' && Date.parse(wait.retryAt) > Date.now()) {
      return wait
    }
    const run = await this.execute(supplierId, attemptId, 'scheduled', {
      documentOperation,
      documentRecovery: true
    })
    if (!run || run.status === 'running') {
      return 'retry'
    }
    return storage.documentRecovery(supplierId, attemptId, documentOperation)?.wait ?? 'settled'
  }

  readonly run = (
    supplierId: PegolottiSupplierId,
    runId: string,
    trigger: PegolottiSupplierRun['trigger']
  ) =>
    trigger === 'scheduled' && this.metroInvoiceBackfill.isActive(supplierId)
      ? Promise.resolve(null)
      : this.execute(supplierId, runId, trigger)

  private async runMetroInvoiceBackfill(jobId: string, intervalSeconds: MetroBackfillInterval) {
    if (!this.services.canResumeDocuments('metro')) {
      return null
    }
    const result: { outcome?: SupplierInvoiceBackfillResult } = {}
    const run = await this.execute('metro', randomUUID(), 'scheduled', {
      documentOperation: 'invoice-list',
      invoiceBackfill: { jobId, intervalSeconds },
      onInvoiceBackfillResult: (outcome) => {
        result.outcome = outcome
      }
    })
    return run && result.outcome
      ? { outcome: result.outcome, downloaded: run.invoiceCount ?? 0 }
      : null
  }

  private canStartMetroInvoiceBackfill(): boolean {
    try {
      return Boolean(
        this.services.storage.metroInvoiceBackfill.boundAccount() &&
        this.services.supplier('metro').collectDocuments
      )
    } catch {
      return false
    }
  }

  private async execute(
    supplierId: PegolottiSupplierId,
    runId: string,
    trigger: PegolottiSupplierRun['trigger'],
    options?: CollectionOptions
  ): Promise<PegolottiSupplierRun | null> {
    const { storage, connections, promotionsRunning } = this.services
    const previous = storage.run(supplierId, runId)
    if (
      previous &&
      previous.status !== 'running' &&
      !(
        options?.documentRecovery &&
        options.documentOperation &&
        storage.documentRecovery(supplierId, runId, options.documentOperation)
      )
    ) {
      return previous
    }
    if (isPegolottiLiveSupplierId(supplierId) && promotionsRunning(supplierId)) {
      return null
    }
    const active = this.active(supplierId)
    if (active) {
      if (!previous) {
        return null
      }
      await active
      return storage.run(supplierId, runId)
    }
    connections.assertPortalClosed(supplierId)
    await this.sync(supplierId, trigger, { ...options, runId })
    return storage.run(supplierId, runId)
  }

  sync(
    supplierId: PegolottiSupplierId,
    trigger: PegolottiSupplierRun['trigger'],
    options: CollectionOptions = {}
  ): Promise<PegolottiSnapshot> {
    const existing = this.active(supplierId)
    if (existing) {
      return existing
    }
    const {
      supplier,
      storage,
      connections,
      queueInvoiceAnalysis,
      refreshStock,
      onSupplierChange,
      report,
      monitor,
      snapshot
    } = this.services
    const deadline = options.documentOperation
      ? storage.scheduled().find(({ id }) => id === supplierId)?.nextRunAt
      : undefined
    const id = options.runId ?? randomUUID()
    const startedAt = Date.now()
    const job = collectSupplierRun({
      supplier: supplier(supplierId),
      storage,
      connections,
      trigger,
      ...options,
      runId: id,
      nextRun: () => deadline ?? nextSupplierRun(),
      queueInvoiceAnalysis,
      refreshStock,
      onSupplierChange,
      report
    })
      .then((result) => {
        if (result) {
          options.onInvoiceBackfillResult?.(result)
        }
        return snapshot()
      })
      .catch((error: unknown) => {
        monitor.requireRecovery()
        throw error
      })
      .finally(() => {
        this.running.delete(supplierId)
        monitor.schedule()
        onSupplierChange?.(supplierId)
      })
    const kind = options.invoiceBackfill
      ? 'metro-backfill'
      : options.documentOperation === 'invoice-list'
        ? 'invoices'
        : (options.documentOperation ?? 'collection')
    this.running.set(supplierId, { id, kind, startedAt, job })
    return job
  }
}
