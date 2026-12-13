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
  | 'refreshCatalogue'
  | 'onSupplierChange'
  | 'report'
> & {
  supplier: (id: PegolottiSupplierId) => SupplierAdapter
  snapshot: () => Promise<PegolottiSnapshot>
  monitor: SupplierMonitor
  commerceBusy: (id: PegolottiLiveSupplierId) => boolean | undefined
  canResumeDocuments: (id: PegolottiLiveSupplierId) => boolean
}

type CollectionOptions = Pick<
  Parameters<typeof collectSupplierRun>[0],
  | 'verifiedAccount'
  | 'firstOnly'
  | 'startup'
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
  private readonly requested = new Map<
    PegolottiSupplierId,
    {
      id: string
      startedAt: number
      job: Promise<PegolottiSnapshot>
      result: Promise<PegolottiSupplierRun | null>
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

  async start(): Promise<void> {
    await this.services.monitor.start()
    await this.metroInvoiceBackfill.activate()
  }

  stop(): void {
    this.metroInvoiceBackfill.stop()
    this.services.monitor.stop()
  }

  activeIds(): Set<PegolottiSupplierId> {
    return new Set(this.running.keys())
  }

  active(supplierId: PegolottiSupplierId): Promise<PegolottiSnapshot> | undefined {
    return this.running.get(supplierId)?.job ?? this.requested.get(supplierId)?.job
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
    if (
      !supportsOperation ||
      !adapter.collectDocuments ||
      !(await storage.hasBoundAccount(supplierId))
    ) {
      return 'settled'
    }
    const previous = await storage.run(supplierId, runId)
    const recorded = await storage.documentRecovery(supplierId, runId, documentOperation)
    const attemptId = previous?.status === 'interrupted' && !recorded ? `${runId}-restart` : runId
    const wait = (
      attemptId === runId
        ? recorded
        : await storage.documentRecovery(supplierId, attemptId, documentOperation)
    )?.wait
    if (
      wait?.kind === 'login' &&
      (await connections.read(supplierId)).connectionStatus !== 'connected'
    ) {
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
    return (
      (await storage.documentRecovery(supplierId, attemptId, documentOperation))?.wait ?? 'settled'
    )
  }

  readonly run = (
    supplierId: PegolottiSupplierId,
    runId: string,
    trigger: PegolottiSupplierRun['trigger']
  ) => {
    if (trigger === 'scheduled' && this.metroInvoiceBackfill.isActive(supplierId)) {
      return Promise.resolve(null)
    }
    const existing = this.requested.get(supplierId)
    if (existing) {
      return existing.id === runId ? existing.result : Promise.resolve(null)
    }
    const result = Promise.resolve()
      .then(async () => {
        await this.metroInvoiceBackfill.ready
        return trigger === 'scheduled' && this.metroInvoiceBackfill.isActive(supplierId)
          ? null
          : this.execute(supplierId, runId, trigger)
      })
      .finally(() => this.requested.delete(supplierId))
    const job = result.then(() => this.services.snapshot())
    void job.catch(() => undefined)
    this.requested.set(supplierId, { id: runId, startedAt: Date.now(), job, result })
    return result
  }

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

  private async canStartMetroInvoiceBackfill(): Promise<boolean> {
    try {
      return Boolean(
        (await this.services.storage.metroInvoiceBackfill.boundAccount()) &&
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
    const { storage, connections, commerceBusy } = this.services
    const previous = await storage.run(supplierId, runId)
    if (
      previous &&
      previous.status !== 'running' &&
      !(
        options?.documentRecovery &&
        options.documentOperation &&
        (await storage.documentRecovery(supplierId, runId, options.documentOperation))
      )
    ) {
      return previous
    }
    if (isPegolottiLiveSupplierId(supplierId) && commerceBusy(supplierId)) {
      return null
    }
    const active = this.running.get(supplierId)?.job
    if (active) {
      if (!previous) {
        return null
      }
      await active
      return storage.run(supplierId, runId)
    }
    connections.assertPortalClosed(supplierId)
    await this.beginCollection(supplierId, trigger, { ...options, runId }, true)
    return storage.run(supplierId, runId)
  }

  sync(
    supplierId: PegolottiSupplierId,
    trigger: PegolottiSupplierRun['trigger'],
    options: CollectionOptions = {}
  ): Promise<PegolottiSnapshot> {
    return this.beginCollection(supplierId, trigger, options)
  }

  private async beginCollection(
    supplierId: PegolottiSupplierId,
    trigger: PegolottiSupplierRun['trigger'],
    options: CollectionOptions = {},
    requested = false
  ): Promise<PegolottiSnapshot> {
    const existing =
      this.running.get(supplierId)?.job ??
      (!requested ? this.requested.get(supplierId)?.job : undefined)
    if (existing) {
      return existing
    }
    if (isPegolottiLiveSupplierId(supplierId) && this.services.commerceBusy(supplierId)) {
      throw new Error('Une opération de ce fournisseur est déjà en cours.')
    }
    const {
      supplier,
      storage,
      connections,
      queueInvoiceAnalysis,
      refreshCatalogue,
      onSupplierChange,
      report,
      monitor,
      snapshot
    } = this.services
    const id = options.runId ?? randomUUID()
    const startedAt = Date.now()
    const job = Promise.resolve().then(async () => {
      try {
        const deadline = options.documentOperation
          ? (await storage.scheduled()).find(({ id }) => id === supplierId)?.nextRunAt
          : undefined
        const result = await collectSupplierRun({
          supplier: supplier(supplierId),
          storage,
          connections,
          trigger,
          ...options,
          runId: id,
          nextRun: () => deadline ?? nextSupplierRun(),
          queueInvoiceAnalysis,
          refreshCatalogue,
          onSupplierChange,
          report
        })
        if (result) {
          options.onInvoiceBackfillResult?.(result)
        }
        return await snapshot()
      } catch (error: unknown) {
        monitor.requireRecovery()
        throw error
      } finally {
        this.running.delete(supplierId)
        await monitor.schedule()
        onSupplierChange?.(supplierId)
      }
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
