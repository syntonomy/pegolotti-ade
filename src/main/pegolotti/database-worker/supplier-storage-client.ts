import {
  supplierDatabaseDomain,
  supplierStorageIdentity,
  type Domain,
  type SupplierDatabaseRemote
} from './supplier-database-domain-client'
export type { SupplierDatabaseRemote } from './supplier-database-domain-client'
import { restaurantMenuSource } from '../restaurant-menu-source'
import { loadRestaurantMenuHtml, parseRestaurantMenuHtml } from '../restaurant-menu-public'
import type { SupplierIdentity } from '../supplier-adapter'
import type { PegolottiSupplierId } from '../../../shared/pegolotti'
import type { PegolottiLogReporter } from '../pegolotti-logs'
import { SupplierInvoiceDownloads } from '../supplier-invoice-downloads'
import type { SupplierStorage } from '../supplier-storage'
import { PegolottiDatabaseClient } from './pegolotti-database-client'
import type { PegolottiDatabaseEvent } from './pegolotti-database-protocol'

type OrderCatalogueDeliveryReservation = {
  reserveReviewDelivery(
    suppliers: Parameters<SupplierStorage['orderCatalogueCases']['reserveReviewDelivery']>[0],
    destination: Parameters<SupplierStorage['orderCatalogueCases']['reserveReviewDelivery']>[1]
  ): ReturnType<SupplierStorage['orderCatalogueCases']['reserveReviewDelivery']>
}

export class SupplierStorageClient {
  private readonly client: PegolottiDatabaseClient
  private readonly identities: SupplierIdentity[]
  private readonly accountRevisions = new Map<PegolottiSupplierId, number>()
  private readonly basketListeners = new Set<() => void>()
  private readonly discoveryListeners = new Set<() => void>()
  readonly ready: Promise<Awaited<ReturnType<SupplierStorage['metadata']>>>

  constructor(
    root: string,
    suppliers: readonly SupplierIdentity[],
    report?: PegolottiLogReporter,
    onSupplierChange?: (supplierId: PegolottiSupplierId) => void,
    assertAccess?: () => void
  ) {
    this.identities = suppliers.map(supplierStorageIdentity)
    this.client = new PegolottiDatabaseClient(
      { root, suppliers: this.identities },
      (event: PegolottiDatabaseEvent) => {
        switch (event.kind) {
          case 'report':
            report?.(event.event)
            break
          case 'supplier':
            onSupplierChange?.(event.supplierId)
            break
          case 'basket':
            for (const listener of this.basketListeners) {
              listener()
            }
            break
          case 'discovery':
            for (const listener of this.discoveryListeners) {
              listener()
            }
            break
          case 'log':
            break
        }
      },
      undefined,
      null,
      undefined,
      assertAccess
    )
    this.ready = this.suppliers.metadata().then((metadata) => {
      for (const identity of metadata.historicalSuppliers) {
        if (!this.identities.some(({ id }) => id === identity.id)) {
          this.identities.push(identity)
        }
      }
      return metadata
    })
  }

  private domain<K extends Domain>(target: K): SupplierDatabaseRemote<K> {
    return supplierDatabaseDomain(
      target,
      () => this.client,
      () => this.identities
    )
  }

  readonly suppliers = this.domain('suppliers')
  readonly metadata = this.suppliers.metadata
  readonly invoicePath = this.suppliers.invoicePath
  readonly readInvoicePdf = this.suppliers.readInvoicePdf
  readonly setSupplierIdentity = this.suppliers.setSupplierIdentity
  readonly snapshot = this.suppliers.snapshot
  readonly supplierRecords = this.suppliers.supplierRecords
  readonly invoiceRecord = this.suppliers.invoiceRecord
  readonly reconstructedOrderId = this.suppliers.reconstructedOrderId
  readonly mobileOrders = this.suppliers.mobileOrders
  readonly supplierMobileOverview = this.suppliers.supplierMobileOverview
  readonly supplierMobileInvoicePdf = this.suppliers.supplierMobileInvoicePdf
  readonly searchCatalogue = this.suppliers.searchCatalogue
  readonly runHistory = this.suppliers.runHistory
  readonly run = this.suppliers.run
  readonly readSupplierAutomation = this.suppliers.readSupplierAutomation
  readonly invoice = this.suppliers.invoice
  readonly importManualInvoices = this.suppliers.importManualInvoices
  readonly invoiceImportAccountKey = this.suppliers.invoiceImportAccountKey
  readonly pendingInvoiceIds = this.suppliers.pendingInvoiceIds
  readonly invoiceAnalysis = this.suppliers.invoiceAnalysis
  readonly invoiceAnalysisReference = this.suppliers.invoiceAnalysisReference
  readonly invoiceAnalysisProgress = this.suppliers.invoiceAnalysisProgress
  readonly invoiceAnalysisBacklog = this.suppliers.invoiceAnalysisBacklog
  readonly parkInvoiceAnalysis = this.suppliers.parkInvoiceAnalysis
  readonly saveInvoiceAnalysis = this.suppliers.saveInvoiceAnalysis
  readonly setMonitoring = this.suppliers.setMonitoring
  readonly usesNativeScheduler = this.suppliers.usesNativeScheduler
  readonly usesDailyScheduleCadence = this.suppliers.usesDailyScheduleCadence
  readonly markNativeScheduler = this.suppliers.markNativeScheduler
  readonly boundAccount = this.suppliers.boundAccount
  readonly hasBoundAccount = this.suppliers.hasBoundAccount
  readonly accountRevision = (id: PegolottiSupplierId): number => this.accountRevisions.get(id) ?? 0
  readonly bindAccount = async (
    ...args: Parameters<SupplierStorage['bindAccount']>
  ): Promise<void> => {
    const id = args[0]
    const invalidate = () => this.accountRevisions.set(id, this.accountRevision(id) + 1)
    invalidate()
    try {
      await this.suppliers.bindAccount(...args)
    } finally {
      invalidate()
    }
  }
  readonly collectionReferences = this.suppliers.collectionReferences
  readonly resumeMonitoring = this.suppliers.resumeMonitoring
  readonly completeRun = this.suppliers.completeRun
  readonly forgetCancelledPortalOrder = this.suppliers.forgetCancelledPortalOrder
  readonly reconcileRestaurantPurchases = this.suppliers.reconcileRestaurantPurchases
  readonly recoverInterrupted = this.suppliers.recoverInterrupted
  readonly scheduled = this.suppliers.scheduled
  readonly beginRun = this.suppliers.beginRun
  readonly failRun = this.suppliers.failRun
  readonly documentRecovery = this.suppliers.documentRecovery
  readonly restaurantStore = {
    ...this.domain('restaurantStore'),
    productReview: this.domain('productReview'),
    productProposals: this.domain('productProposals')
  }
  readonly basketDraft = {
    ...this.domain('basketDraft'),
    carts: this.domain('basketCarts'),
    receipts: this.domain('basketReceipts'),
    recipeNeedBindings: {
      ...this.domain('recipeNeedBindings'),
      bind: (
        archiveBinding: Parameters<SupplierStorage['basketDraft']['recipeNeedBindings']['bind']>[0],
        recipe: Parameters<SupplierStorage['basketDraft']['recipeNeedBindings']['bind']>[1],
        request: Parameters<SupplierStorage['basketDraft']['recipeNeedBindings']['bind']>[2],
        store: Pick<SupplierDatabaseRemote<'restaurantStore'>, 'product'>,
        assertCurrent: () => void
      ) => {
        if (store.product !== this.restaurantStore.product) {
          throw new Error('Cet article appartient à un autre profil.')
        }
        return this.domain('recipeNeedBindings').bind(
          archiveBinding,
          recipe,
          request,
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the worker replaces this scope marker with its own local store before invoking the typed method.
          { pegolottiDatabaseRestaurantStore: true } as unknown as Parameters<
            SupplierStorage['basketDraft']['recipeNeedBindings']['bind']
          >[3],
          assertCurrent
        )
      }
    },
    recipeEdits: this.domain('recipeEdits'),
    onChange: (listener: () => void) => {
      this.basketListeners.add(listener)
      return () => this.basketListeners.delete(listener)
    }
  }
  readonly supplierDiscovery = {
    ...this.domain('supplierDiscovery'),
    onChanged: (listener: () => void) => {
      this.discoveryListeners.add(listener)
      return () => this.discoveryListeners.delete(listener)
    }
  }
  readonly restaurantMenu = {
    ...this.domain('restaurantMenu'),
    preview: async (url: string, assertCurrent: () => void) => {
      const source = restaurantMenuSource(url)
      const html = await loadRestaurantMenuHtml(source)
      assertCurrent()
      return this.domain('restaurantMenu').stage(parseRestaurantMenuHtml(source, html))
    }
  }
  readonly commercialModules = this.domain('commercialModules')
  readonly declaredCommercialConditions = this.domain('declaredCommercialConditions')
  readonly invoiceCorrections = this.domain('invoiceCorrections')
  readonly invoiceDelegations = this.domain('invoiceDelegations')
  readonly invoiceVersions = this.domain('invoiceVersions')
  readonly invoiceRelations = this.domain('invoiceRelations')
  readonly orderCatalogueCases = {
    ...this.domain('orderCatalogueCases'),
    invoiceDocuments: this.domain('invoiceDocuments'),
    reviews: this.domain('orderReviews'),
    revision: () => this.client.revision(),
    reserveReviewDelivery: (
      suppliers: Parameters<SupplierStorage['orderCatalogueCases']['reserveReviewDelivery']>[0],
      destination: Parameters<SupplierStorage['orderCatalogueCases']['reserveReviewDelivery']>[1]
    ) =>
      this.client
        .methods<OrderCatalogueDeliveryReservation, 'reserveReviewDelivery'>(
          'orderCatalogueCases',
          ['reserveReviewDelivery']
        )
        .reserveReviewDelivery(suppliers, destination)
  }
  readonly catalogueProducts = {
    ...this.domain('catalogueProducts'),
    sourceStatus: (
      supplierId: Parameters<SupplierStorage['catalogueProducts']['sourceStatus']>[0],
      accountKey: string
    ) => {
      const remote = this.domain('catalogueProducts')
      return {
        check: (value: string) => remote.checkSource(supplierId, accountKey, value),
        unavailable: (
          proof: Parameters<
            ReturnType<SupplierStorage['catalogueProducts']['sourceStatus']>['unavailable']
          >[0]
        ) => remote.recordSourceUnavailable(supplierId, accountKey, proof),
        available: (value: string) => remote.recordSourceAvailable(supplierId, accountKey, value)
      }
    }
  }
  readonly promotions = this.domain('promotions')
  readonly invoiceDownloads = new SupplierInvoiceDownloads(this.domain('invoiceDownloadCadence'))
  readonly metroInvoiceBackfill = this.domain('metroInvoiceBackfill')
  readonly prices = this.domain('prices')

  revision(): number {
    return this.client.revision()
  }

  dispose(): void {
    this.client.dispose()
  }
}

export { SupplierStorageClient as SupplierStorage }
