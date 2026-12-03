import type Database from '../sqlite/sync-database'
import type { SupplierIdentity } from './supplier-adapter'
import { initializeSupplierSchema } from './supplier-schema'
import { initializeSupplierOrderSchema } from './supplier-orders'
import { initializeSupplierInvoiceAnalysisSchema } from './supplier-invoice-analysis-store'
import { initializeRestaurantStoreSchema } from './restaurant-store'
import { initializeRestaurantMenu } from './restaurant-menu-store'
import { initializeSupplierDiscovery } from './supplier-discovery'
import { initializeDeclaredCommercialConditions } from './declared-commercial-conditions'
import { initializeSupplierOrderCatalogueCases } from './supplier-order-catalogue-cases'
import { readHistoricalSupplierIdentities } from './supplier-snapshot'

export function initializeSupplierStorage(
  db: Database,
  suppliers: readonly SupplierIdentity[],
  initializeInvoiceDelegations: (db: Database) => void
): SupplierIdentity[] {
  initializeSupplierSchema(db)
  initializeSupplierOrderSchema(db)
  const historical = readHistoricalSupplierIdentities(db, suppliers)
  initializeSupplierInvoiceAnalysisSchema(db, suppliers)
  initializeInvoiceDelegations(db)
  initializeRestaurantStoreSchema(db)
  initializeRestaurantMenu(db)
  initializeSupplierDiscovery(db)
  initializeDeclaredCommercialConditions(db)
  initializeSupplierOrderCatalogueCases(db)
  const seed = db.prepare('INSERT OR IGNORE INTO suppliers (id) VALUES (?)')
  for (const { id } of suppliers) {
    seed.run(id)
  }
  return historical
}
