import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import type { SupplierDatabaseRemote } from './database-worker/supplier-storage-client'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { SupplierLoginRequired, type SupplierAdapter } from './supplier-adapter'
import { supplierFailureLog } from './supplier-failure-log'
import {
  createSupplierPortalPass,
  withStoredSupplierPortalWait,
  type SupplierPortalWaitStore
} from './supplier-portal-pass'
import type { PegolottiLogReporter } from './pegolotti-logs'

export class SupplierPromotions {
  private readonly running = new Map<
    PegolottiLiveSupplierId,
    { runId: string; startedAt: number; controller: AbortController }
  >()

  constructor(
    readonly observations: SupplierPromotionStorage,
    private readonly supplier: (id: PegolottiLiveSupplierId) => SupplierAdapter,
    private readonly verify: (supplier: SupplierAdapter) => Promise<string>,
    private readonly busy: (id: PegolottiLiveSupplierId) => boolean,
    private readonly onChange?: (id: PegolottiLiveSupplierId) => void,
    private readonly report?: PegolottiLogReporter,
    private readonly portalWaits?: (
      id: PegolottiLiveSupplierId,
      background: boolean
    ) => SupplierPortalWaitStore
  ) {}

  isRunning(id: PegolottiLiveSupplierId): boolean {
    return this.running.has(id)
  }

  activeRun(id: PegolottiLiveSupplierId): string | undefined {
    return this.running.get(id)?.runId
  }

  activeRunStartedAt(id: PegolottiLiveSupplierId): number | undefined {
    return this.running.get(id)?.startedAt
  }

  supports(id: PegolottiLiveSupplierId): boolean {
    return typeof this.supplier(id).promotions === 'function'
  }

  stop(): void {
    for (const { controller } of this.running.values()) {
      controller.abort()
    }
  }

  async run(id: PegolottiLiveSupplierId, runId: string, background = true) {
    const previous = await this.observations.receipt(id, runId)
    if (previous) {
      return previous
    }
    if (this.running.has(id) || this.busy(id)) {
      return null
    }
    const supplier = this.supplier(id)
    const { promotions } = supplier
    if (!promotions) {
      throw new Error('Le relevé des promotions est indisponible pour ce fournisseur.')
    }
    const controller = new AbortController()
    const { signal } = controller
    const startedAt = Date.now()
    this.running.set(id, { runId, startedAt, controller })
    this.onChange?.(id)
    try {
      const account = await this.verify(supplier)
      signal.throwIfAborted()
      // A portal pause ends the relevé as a temporary failure with the portal's retry date.
      const observations = await withStoredSupplierPortalWait(
        this.portalWaits?.(id, background),
        () => createSupplierPortalPass(signal).run(() => promotions.call(supplier, account, signal))
      )
      signal.throwIfAborted()
      await this.observations.record(id, runId, observations)
      this.report?.({
        succeeded: ['promotions'],
        supplierId: id,
        startedAt: new Date(startedAt).toISOString()
      })
    } catch (error) {
      if (signal.aborted) {
        return null
      }
      const diagnostic = supplierFailureLog(error)
      await this.observations.record(
        id,
        runId,
        error instanceof SupplierLoginRequired ? 'needs_login' : 'failed',
        diagnostic
      )
      this.report?.({
        ...diagnostic,
        operation: 'promotions',
        supplierId: id,
        runId
      })
    } finally {
      this.running.delete(id)
      this.onChange?.(id)
    }
    return this.observations.receipt(id, runId)
  }
}

type SupplierPromotionStorage = AwaitableDatabaseMethods<SupplierDatabaseRemote<'promotions'>>
