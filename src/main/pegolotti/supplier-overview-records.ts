import type Database from '../sqlite/sync-database'
import type { PegolottiSupplierId } from '../../shared/pegolotti'
import type { PegolottiSupplierOverviewRecords } from '../../shared/pegolotti-supplier-records'
import type { SupplierIdentity } from './supplier-adapter'
import { readSupplierOrderPreviews } from './supplier-order-queries'
import { readSupplierId, readSupplierInvoices } from './supplier-snapshot'

const previewLimit = 3

export function readSupplierOverviewRecords(
  db: Database,
  suppliers: readonly SupplierIdentity[]
): PegolottiSupplierOverviewRecords[] {
  const records = new Map<PegolottiSupplierId, PegolottiSupplierOverviewRecords>(
    suppliers.map(({ id }) => [
      id,
      {
        supplierId: id,
        orderCount: 0,
        detailedOrderCount: 0,
        recentOrders: [],
        invoiceCount: 0,
        recentInvoices: [],
        priceCount: 0
      }
    ])
  )
  const ids = [...records.keys()]
  const placeholders = ids.map(() => '?').join(', ')
  for (const { hasDetails, ...order } of readSupplierOrderPreviews(db, suppliers)) {
    const record = records.get(order.supplierId)!
    record.orderCount++
    if (hasDetails) {
      record.detailedOrderCount++
    }
    if (record.recentOrders.length < previewLimit) {
      record.recentOrders.push(order)
    }
  }
  for (const invoice of readSupplierInvoices(db, ids, placeholders)) {
    const record = records.get(invoice.supplierId)!
    record.invoiceCount++
    if (record.recentInvoices.length < previewLimit) {
      record.recentInvoices.push(invoice)
    }
  }
  const prices = db
    .prepare(`
      SELECT supplierId, COUNT(*) AS priceCount, MAX(observedAt) AS latestPrice
      FROM prices WHERE supplierId IN (${placeholders}) GROUP BY supplierId
    `)
    .all(...ids)
  for (const { supplierId, priceCount, latestPrice } of prices) {
    const record = records.get(readSupplierId(supplierId, ids))!
    record.priceCount = Number(priceCount)
    if (typeof latestPrice === 'string') {
      record.latestPrice = latestPrice
    }
  }
  return [...records.values()]
}
