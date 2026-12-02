import {
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId,
  type PegolottiOrderSource,
  type PegolottiSupplierId
} from '../../shared/pegolotti'
import type { PegolottiSupplierOrderPreview } from '../../shared/pegolotti-supplier-records'
import type Database from '../sqlite/sync-database'
import type { SupplierIdentity } from './supplier-adapter'

export type OrderPage = { offset: number; limit: number; supplierId?: PegolottiLiveSupplierId }

export function orderFilters(
  sources: ReadonlyMap<PegolottiSupplierId, PegolottiOrderSource | undefined>
) {
  const predicates = [...sources.values()].map((source) =>
    source ? '(supplierOrders.supplierId = ? AND source = ?)' : '(supplierOrders.supplierId = ?)'
  )
  const args = [...sources].flatMap(([id, source]) => (source ? [id, source] : [id]))
  return {
    where: `(${predicates.join(' OR ')})
    AND (source <> 'invoice' OR NOT EXISTS (
      SELECT 1 FROM supplierInvoiceInactiveDocuments AS inactive
      WHERE inactive.supplierId = supplierOrders.supplierId
        AND inactive.invoiceId = supplierOrders.sourceInvoiceId
    ))`,
    args
  }
}

export function configuredOrderSources(suppliers: readonly SupplierIdentity[], page?: OrderPage) {
  return new Map(
    suppliers
      .filter(
        ({ id, connectorArchived }) =>
          !page ||
          (!connectorArchived &&
            isPegolottiLiveSupplierId(id) &&
            (!page.supplierId || id === page.supplierId))
      )
      .filter(({ orderSource, orderHistory }) => orderSource || orderHistory)
      .map(({ id, orderSource }) => [id, orderSource] as const)
  )
}

export function readSupplierOrderPreviews(
  db: Database,
  suppliers: readonly SupplierIdentity[]
): (PegolottiSupplierOrderPreview & { hasDetails: boolean })[] {
  const sources = configuredOrderSources(suppliers)
  if (!sources.size) {
    return []
  }
  const { where, args } = orderFilters(sources)
  return db
    .prepare(`
      SELECT supplierId, id, reference, orderedOn, sourceInvoiceIssuedOn, totalCents,
        detailsStatus = 'available' AND json_array_length(linesJson) > 0 AS hasDetails
      FROM supplierOrders WHERE ${where}
      ORDER BY COALESCE(orderedOn, sourceInvoiceIssuedOn) DESC, id DESC, supplierId
    `)
    .all(...args)
    .map((row) => ({
      supplierId: row.supplierId as PegolottiSupplierId,
      id: String(row.id),
      reference: String(row.reference),
      orderedOn: typeof row.orderedOn === 'string' ? row.orderedOn : null,
      sourceInvoiceIssuedOn:
        typeof row.sourceInvoiceIssuedOn === 'string' ? row.sourceInvoiceIssuedOn : null,
      totalCents: typeof row.totalCents === 'number' ? row.totalCents : null,
      hasDetails: row.hasDetails === 1
    }))
}

export function readReconstructedOrderId(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  invoiceId: string
): string | null {
  const { where, args } = orderFilters(new Map([[supplierId, 'invoice']]))
  const matches = db
    .prepare(`SELECT id FROM supplierOrders WHERE ${where} AND sourceInvoiceId = ? LIMIT 2`)
    .all(...args, invoiceId)
  return matches.length === 1 ? String(matches[0].id) : null
}

export function readPurchasedProductExample(
  db: Database,
  suppliers: readonly SupplierIdentity[]
): { productId: string; productName: string } | null {
  const sources = configuredOrderSources(suppliers)
  if (!sources.size) {
    return null
  }
  const { where, args } = orderFilters(sources)
  const product = db
    .prepare(`
      SELECT product.id, product.name FROM supplierOrders
      JOIN restaurantOrderLineLinks AS link
        ON link.supplierId = supplierOrders.supplierId AND link.orderId = supplierOrders.id
      JOIN restaurantProducts AS product ON product.id = link.productId
      WHERE ${where} AND product.mergedInto IS NULL
      ORDER BY COALESCE(orderedOn, sourceInvoiceIssuedOn) DESC, supplierOrders.id DESC,
        supplierOrders.supplierId, link.lineNumber
      LIMIT 1
    `)
    .get(...args)
  return product ? { productId: String(product.id), productName: String(product.name) } : null
}
