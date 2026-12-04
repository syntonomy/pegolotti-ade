import type { SupplierStorage } from '../supplier-storage'
import type { PegolottiLogStore } from '../pegolotti-logs'
import type { PegolottiConnectorActivationStore } from '../connector-activation-store'
import type { PegolottiMaintenanceCoordinator } from '../incident-orchestration'
import type { SupplierLoginDestinationStore } from '../supplier-login-destination-store'

export type PegolottiSupplierDatabaseDomains = {
  suppliers: SupplierStorage
  restaurantStore: SupplierStorage['restaurantStore']
  productReview: SupplierStorage['restaurantStore']['productReview']
  productProposals: SupplierStorage['restaurantStore']['productProposals']
  basketDraft: SupplierStorage['basketDraft']
  basketCarts: SupplierStorage['basketDraft']['carts']
  basketReceipts: SupplierStorage['basketDraft']['receipts']
  recipeNeedBindings: SupplierStorage['basketDraft']['recipeNeedBindings']
  recipeEdits: SupplierStorage['basketDraft']['recipeEdits']
  restaurantMenu: SupplierStorage['restaurantMenu']
  commercialModules: SupplierStorage['commercialModules']
  declaredCommercialConditions: SupplierStorage['declaredCommercialConditions']
  supplierDiscovery: SupplierStorage['supplierDiscovery']
  invoiceCorrections: SupplierStorage['invoiceCorrections']
  invoiceDelegations: SupplierStorage['invoiceDelegations']
  invoiceVersions: SupplierStorage['invoiceVersions']
  invoiceRelations: SupplierStorage['invoiceRelations']
  orderCatalogueCases: SupplierStorage['orderCatalogueCases']
  invoiceDocuments: SupplierStorage['orderCatalogueCases']['invoiceDocuments']
  orderReviews: SupplierStorage['orderCatalogueCases']['reviews']
  catalogueProducts: SupplierStorage['catalogueProducts']
  promotions: SupplierStorage['promotions']
  invoiceDownloadCadence: SupplierStorage['invoiceDownloads']
  metroInvoiceBackfill: SupplierStorage['metroInvoiceBackfill']
  prices: SupplierStorage['prices']
}

export type PegolottiDatabaseDomains = PegolottiSupplierDatabaseDomains & {
  logs: PegolottiLogStore
  maintenanceDelivery: PegolottiLogStore['maintenanceDelivery']
  connectors: PegolottiConnectorActivationStore
  supplierLoginDestinations: SupplierLoginDestinationStore
  connectorRegistration: {
    reserve(mode?: 'native'): string
    read(): PegolottiMaintenanceCoordinator | null
    readAll(): PegolottiMaintenanceCoordinator[]
    save(coordinator: PegolottiMaintenanceCoordinator): void
  }
  pos: { execute(): Promise<unknown> }
}
