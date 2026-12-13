import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type Database from '../sqlite/sync-database'
import type { SupplierCataloguePage } from './supplier-adapter'
import { foldCatalogueText } from './supplier-catalogue'
import { catalogueGtinWriter } from './supplier-catalogue-gtins'
import { normalizeCatalogueIdentity } from './supplier-catalogue-identity'
import { supplierCatalogueSourceUrl } from './supplier-catalogue-source-status'
import { commitCatalogueImportProgress } from './supplier-catalogue-state'
import { supplierStockWriter } from './supplier-stock-history'
import { cataloguePriceObservationWriter } from './supplier-catalogue-price-history'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { separatePackagingOrigin } from './supplier-catalogue-packaging'
import { keepSupplierQuantityObservations } from './supplier-catalogue-portal-observations'
import { withoutPlaceholderStock } from './supplier-stock-evidence'

export type SupplierCatalogueCommitCapabilities = {
  checksStock?: boolean
  /** The collection reads no prices, so catalogue readings carry the supplier's price history. */
  recordsPrices?: boolean
}

const maxProductBytes = 64 * 1024
function listingUrl(value: string | null | undefined): string | null | undefined {
  return value ? supplierCatalogueSourceUrl(value) : value
}

function searchable(product: PegolottiCatalogueProduct): string {
  return foldCatalogueText(
    [
      product.name,
      product.reference,
      product.brand,
      product.category,
      product.variant,
      product.packaging,
      product.format
    ]
      .filter(Boolean)
      .join(' ')
  )
}

export function commitSupplierCataloguePage(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  scanId: string,
  page: SupplierCataloguePage,
  accountKey?: string,
  capabilities: SupplierCatalogueCommitCapabilities = {}
): void {
  db.exec('BEGIN IMMEDIATE')
  try {
    const now = new Date().toISOString()
    const save = db.prepare(`
      INSERT INTO supplierCatalogueProducts(supplierId,id,scanId,label,keywords,document)
      VALUES (?,?,?,?,?,?) ON CONFLICT(supplierId,id) DO UPDATE
      SET scanId=excluded.scanId,label=excluded.label,keywords=excluded.keywords,document=excluded.document
    `)
    const saveGtins = catalogueGtinWriter(db)
    const saveStock = supplierStockWriter(db, supplierId, accountKey)
    const savePrice = capabilities.recordsPrices
      ? cataloguePriceObservationWriter(db, supplierId)
      : undefined
    const keepObservations = keepSupplierQuantityObservations(db, supplierId)
    let rejectedProducts = false
    const prices = { count: 0, changes: 0 }
    for (const listed of page.products) {
      const item = keepObservations(withoutPlaceholderStock(separatePackagingOrigin(listed)))
      const product: PegolottiCatalogueProduct = readPegolottiCatalogueProduct(
        JSON.stringify({
          ...item,
          supplierId,
          observedAt: now,
          identity: normalizeCatalogueIdentity(item.identity),
          sourceUrl: listingUrl(item.sourceUrl),
          imageUrl: listingUrl(item.imageUrl)
        })
      )
      const document = JSON.stringify(product)
      if (
        !product.id ||
        product.id.length > 240 ||
        !product.name ||
        Buffer.byteLength(document) > maxProductBytes
      ) {
        rejectedProducts = true
        continue
      }
      save.run(
        supplierId,
        product.id,
        scanId,
        foldCatalogueText(product.name),
        searchable(product),
        document
      )
      saveGtins(product)
      saveStock(product, now)
      const price = savePrice?.(product)
      prices.count += price ? 1 : 0
      prices.changes += price === 'changed' ? 1 : 0
    }
    if (prices.count) {
      // The collection that started this reading reports the prices it brought.
      db.prepare(`
        UPDATE supplierRuns SET priceCount = COALESCE(priceCount, 0) + ?,
          priceChanges = COALESCE(priceChanges, 0) + ?
        WHERE supplierId = ? AND id = (
          SELECT runId FROM supplierCatalogueImports WHERE supplierId = ? AND scanId = ?
        )
      `).run(prices.count, prices.changes, supplierId, supplierId, scanId)
    }
    commitCatalogueImportProgress(db, supplierId, scanId, page, rejectedProducts, now)
    if (capabilities.checksStock && page.nextCursor === null) {
      db.prepare('UPDATE supplierCatalogueImports SET stockChecked = 1 WHERE supplierId = ?').run(
        supplierId
      )
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
