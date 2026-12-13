import { createHash } from 'node:crypto'
import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type Database from '../sqlite/sync-database'
import type { SqliteRow } from '../sqlite/sqlite-statement'
import { orderCataloguePurchaseLineMaterial } from './supplier-order-catalogue-material-evidence'
import { supplierOrderLineSchema } from './supplier-orders'
import { PEGOLOTTI_STORE_REVIEW_WORKFLOW } from '../../shared/pegolotti-store-review'
import { catalogueProductReviewFacts } from './restaurant-product-local-candidates'
import type { ProductReviewMaterial } from './restaurant-product-review-work'

export function catalogueReviewEvidence(db: Database, supplierId: string): string {
  const hash = createHash('sha256')
  for (const { document } of catalogueDocuments(db, supplierId)) {
    const product = JSON.parse(String(document)) as PegolottiCatalogueProduct
    hash.update(JSON.stringify(catalogueProductReviewFacts(product)))
  }
  return hash.digest('hex')
}

function catalogueDocuments(db: Database, supplierId: string) {
  return db
    .prepare(`SELECT id, document FROM supplierCatalogueProducts
    WHERE supplierId = ? AND json_valid(document) ORDER BY id`)
    .iterate(supplierId)
}

function catalogueProof(db: Database, supplierId: string): string {
  const hash = createHash('sha256')
  for (const row of catalogueDocuments(db, supplierId)) {
    hash.update(JSON.stringify(row))
  }
  return hash.digest('hex')
}

function purchaseMaterial(rows: readonly SqliteRow[]) {
  return rows.map(({ supplierId, id, invoiceId, lines }) => {
    const raw: unknown = typeof lines === 'string' ? JSON.parse(lines) : null
    const material = Array.isArray(raw)
      ? raw.flatMap((line) => {
          const parsed = supplierOrderLineSchema.safeParse(line)
          return parsed.success ? [orderCataloguePurchaseLineMaterial(parsed.data)] : []
        })
      : []
    return [supplierId, id ?? invoiceId, material]
  })
}

export function readRestaurantProductReview(
  db: Database,
  botId: string,
  suppliers: readonly PegolottiLiveSupplierId[],
  catalogueEvidence: (supplierId: string, scan: string) => string,
  catalogueSuppliers: readonly PegolottiLiveSupplierId[] = suppliers
): ProductReviewMaterial | null {
  if (!db.prepare('SELECT 1 FROM restaurantProducts WHERE mergedInto IS NULL LIMIT 1').get()) {
    return null
  }
  const imports = db
    .prepare(`SELECT supplierId, scanId, status, batches FROM supplierCatalogueImports
      WHERE supplierId IN (SELECT value FROM json_each(?)) ORDER BY supplierId`)
    .all(JSON.stringify(catalogueSuppliers))
  const catalogues = imports.filter(
    ({ status, batches }) => (status === 'complete' || status === 'partial') && Number(batches) > 0
  )
  const orders = db
    .prepare(`SELECT supplierId, id, linesJson AS lines FROM supplierOrders
      WHERE supplierId IN (SELECT value FROM json_each(?)) AND detailsStatus = 'available' AND linesJson <> '[]'
      ORDER BY supplierId, id`)
    .all(JSON.stringify(suppliers))
  const invoices = db
    .prepare(`SELECT supplierId, invoiceId, json_extract(result, '$.lines') AS lines FROM supplierInvoiceAnalyses
      WHERE supplierId IN (SELECT value FROM json_each(?)) AND json_array_length(result, '$.lines') > 0
      ORDER BY supplierId, invoiceId`)
    .all(JSON.stringify(suppliers))
  const catalogueReady =
    catalogueSuppliers.length > 0 &&
    !imports.some(({ status }) => status === 'running') &&
    catalogues.length > 0
  const scope = JSON.stringify([PEGOLOTTI_STORE_REVIEW_WORKFLOW, botId, [...suppliers].sort()])
  const evidence = catalogues.map(({ supplierId, scanId, batches, status }) => [
    supplierId,
    status,
    catalogueEvidence(String(supplierId), JSON.stringify([scanId, batches]))
  ])
  const materialRevision = createHash('sha256')
    .update(
      JSON.stringify([
        PEGOLOTTI_STORE_REVIEW_WORKFLOW,
        [...catalogueSuppliers].sort(),
        purchaseMaterial(orders),
        purchaseMaterial(invoices),
        evidence,
        db.prepare('SELECT brand, size FROM restaurantReplacementRules').get() ?? null
      ])
    )
    .digest('hex')
  const complete = catalogues.map(({ supplierId }) => [
    supplierId,
    catalogueProof(db, String(supplierId))
  ])
  const proofRevision = createHash('sha256')
    .update(JSON.stringify([orders, invoices, complete]))
    .digest('hex')
  return {
    botId,
    scope,
    revision: materialRevision,
    materialRevision,
    proofRevision,
    suppliers: catalogueSuppliers,
    localSuppliers: suppliers,
    catalogueReady
  }
}

export function readProductReviewHistoricalSuppliers(db: Database): PegolottiLiveSupplierId[] {
  return db
    .prepare(`SELECT supplierId FROM restaurantPurchaseProductKeys WHERE supplierId IS NOT NULL
    UNION SELECT supplierId FROM restaurantProductOffers
    UNION SELECT supplierId FROM supplierOrders
    UNION SELECT supplierId FROM supplierInvoiceAnalyses ORDER BY supplierId`)
    .all()
    .flatMap(({ supplierId }) => (isPegolottiLiveSupplierId(supplierId) ? [supplierId] : []))
}

export function readProductReviewCataloguedSuppliers(db: Database): PegolottiLiveSupplierId[] {
  return db
    .prepare(`SELECT supplierId FROM supplierCatalogueImports
    WHERE status IN ('complete', 'partial') AND batches > 0 ORDER BY supplierId`)
    .all()
    .flatMap(({ supplierId }) => (isPegolottiLiveSupplierId(supplierId) ? [supplierId] : []))
}
