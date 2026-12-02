import type Database from '../sqlite/sync-database'
import type {
  PegolottiSupplierRecords,
  PegolottiSupplierRecordsScope
} from '../../shared/pegolotti-supplier-records'
import { attachRestaurantOrderArticles } from './restaurant-order-articles'
import type { SupplierIdentity } from './supplier-adapter'
import { readConfiguredSupplierOrders } from './supplier-orders'
import { readPurchasedProductExample } from './supplier-order-queries'
import { readSupplierOverviewRecords } from './supplier-overview-records'
import { readSupplierInvoices, readSuppliers } from './supplier-snapshot'

export function readSupplierRecords(
  db: Database,
  identities: readonly SupplierIdentity[],
  view: PegolottiSupplierRecordsScope
): PegolottiSupplierRecords {
  db.exec('BEGIN')
  try {
    const suppliers = readSuppliers(db, identities)
    switch (view) {
      case 'suppliers':
        return { view, suppliers, overview: readSupplierOverviewRecords(db, identities) }
      case 'invoices':
      case 'training': {
        const ids = identities.map(({ id }) => id)
        const invoices = readSupplierInvoices(db, ids, ids.map(() => '?').join(', '))
        return view === 'invoices'
          ? { view, suppliers, invoices }
          : { view, suppliers, invoices, storeExample: readPurchasedProductExample(db, identities) }
      }
      case 'orders':
        return {
          view,
          suppliers,
          orders: attachRestaurantOrderArticles(db, readConfiguredSupplierOrders(db, identities))
        }
      case 'prices':
      case 'connections':
        return { view, suppliers }
    }
  } finally {
    db.exec('ROLLBACK')
  }
}
