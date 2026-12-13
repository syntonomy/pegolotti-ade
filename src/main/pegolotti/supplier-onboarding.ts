import type { PegolottiSnapshot } from '../../shared/pegolotti'
import type { SupplierAdapter } from './supplier-adapter'
import type { SupplierCollectionLifecycle } from './supplier-collection-lifecycle'
import type { SupplierCommerce } from './supplier-commerce'
import type { SupplierConnections } from './supplier-connection'

export class SupplierOnboarding {
  constructor(
    private readonly connections: SupplierConnections,
    private readonly collections: SupplierCollectionLifecycle,
    private readonly commerce: SupplierCommerce,
    private readonly snapshot: () => Promise<PegolottiSnapshot>,
    private readonly isCurrent: (supplier: SupplierAdapter) => boolean
  ) {}

  async initialize(
    supplier: SupplierAdapter,
    restore = false,
    refresh = false,
    expectedAccountKey?: string
  ) {
    const account = await this.connections.verifyForOnboarding(
      supplier,
      restore,
      () => this.isCurrent(supplier),
      expectedAccountKey
    )
    if (!account || !this.isCurrent(supplier) || (!restore && !supplier.connect)) {
      return this.snapshot()
    }
    const snapshot = supplier.collect
      ? // A restored session's collection is automatic, never the owner's request.
        await this.collections.sync(supplier.id, restore ? 'scheduled' : 'manual', {
          verifiedAccount: account,
          firstOnly: !refresh,
          startup: restore
        })
      : await this.snapshot()
    if (
      this.isCurrent(supplier) &&
      (await this.connections.read(supplier.id)).connectionStatus === 'connected'
    ) {
      await this.commerce.beginFirstImport(supplier, account)
    }
    return snapshot
  }

  async openPreview(supplier: SupplierAdapter, signal: AbortSignal) {
    const unavailable = () => new Error(`Le portail ${supplier.name} est indisponible.`)
    if (!this.isCurrent(supplier) || !supplier.openCataloguePreview) {
      throw unavailable()
    }
    signal.throwIfAborted()
    const account = await this.connections.verifyAttachedAccount(supplier)
    signal.throwIfAborted()
    if (!this.isCurrent(supplier)) {
      throw unavailable()
    }
    return supplier.openCataloguePreview(account, signal)
  }
}
