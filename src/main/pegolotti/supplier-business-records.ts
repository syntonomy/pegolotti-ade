import type { PegolottiLiveSupplierId, PegolottiSupplierId } from '../../shared/pegolotti'
import type { SupplierStorage } from './database-worker/supplier-storage-client'

export class SupplierBusinessRecords {
  readonly restaurantStore: SupplierStorage['restaurantStore']
  readonly supplierDiscovery: SupplierStorage['supplierDiscovery']
  readonly orderCatalogueCases: SupplierStorage['orderCatalogueCases']
  readonly basketDraft: SupplierStorage['basketDraft']
  readonly restaurantMenu: SupplierStorage['restaurantMenu']
  readonly commercialModules: SupplierStorage['commercialModules']
  readonly declaredCommercialConditions: SupplierStorage['declaredCommercialConditions']
  readonly prices: SupplierStorage['prices']
  readonly invoiceDownloads: SupplierStorage['invoiceDownloads']
  readonly invoiceVersions: SupplierStorage['invoiceVersions']
  readonly invoiceDelegations: SupplierStorage['invoiceDelegations']
  readonly mobileOrders: SupplierStorage['mobileOrders']
  readonly supplierMobileInvoicePdf: SupplierStorage['supplierMobileInvoicePdf']

  constructor(protected readonly storage: SupplierStorage) {
    this.restaurantStore = storage.restaurantStore
    this.supplierDiscovery = storage.supplierDiscovery
    this.orderCatalogueCases = storage.orderCatalogueCases
    this.basketDraft = storage.basketDraft
    this.restaurantMenu = storage.restaurantMenu
    this.commercialModules = storage.commercialModules
    this.declaredCommercialConditions = storage.declaredCommercialConditions
    this.prices = storage.prices
    this.invoiceDownloads = storage.invoiceDownloads
    this.invoiceVersions = storage.invoiceVersions
    this.invoiceDelegations = storage.invoiceDelegations
    this.mobileOrders = storage.mobileOrders.bind(storage)
    this.supplierMobileInvoicePdf = storage.supplierMobileInvoicePdf.bind(storage)
  }

  readonly invoicePath = (id: string): Promise<string> => this.storage.invoicePath(id)
  readonly readInvoicePdf = (id: string): Promise<string> => this.storage.readInvoicePdf(id)
  readonly supplierInvoiceDocument = async (
    supplierId: PegolottiSupplierId,
    id: string
  ): Promise<Uint8Array> => (await this.storage.invoice(id, supplierId)).pdf

  readonly supplierInvoiceAnalysis = (supplierId: PegolottiLiveSupplierId, id: string) =>
    this.storage.invoiceAnalysis(supplierId, id)

  readonly supplierInvoiceAnalysisProgress = (supplierId: PegolottiLiveSupplierId) =>
    this.storage.invoiceAnalysisProgress(supplierId)

  readonly forgetCancelledPortalOrder = (
    supplierId: PegolottiLiveSupplierId,
    accountKey: string,
    orderId: string
  ): Promise<void> => this.storage.forgetCancelledPortalOrder(supplierId, accountKey, orderId)

  readonly storageRevision = (): number => this.storage.revision()
}
