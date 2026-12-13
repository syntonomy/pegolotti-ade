import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type Database from '../sqlite/sync-database'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { readRestaurantOrderLineLinks } from './restaurant-order-line-links'
import { ReviewedRestaurantMatchStale } from './restaurant-product-match-evidence'
import { readOrderCatalogueMatchEvidence } from './supplier-order-catalogue'
import { readSupplierPurchases } from './supplier-purchase-documents'
import { merchandiseLinePositions } from './supplier-purchase-lineage'

export type ReviewedStorePurchaseAnchor = {
  sourceId: string
  lineId: number
  fingerprint: string
}

export function readPurchasedStoreMatchReference(
  db: Database,
  productId: string,
  anchor: ReviewedStorePurchaseAnchor,
  authorizedSuppliers: readonly PegolottiLiveSupplierId[]
) {
  const { purchases } = readSupplierPurchases(db, new Set(authorizedSuppliers))
  const source = purchases.find(({ id }) => id === anchor.sourceId)
  const position =
    source &&
    merchandiseLinePositions(source.order).find(({ position }) => position === anchor.lineId)
  const binding =
    source &&
    position &&
    readRestaurantOrderLineLinks(db)(
      source.order.supplierId,
      source.order.id,
      position.position,
      position.line
    )
  if (
    !source ||
    !position ||
    position.fingerprint !== anchor.fingerprint ||
    binding?.product.id !== productId
  ) {
    throw new ReviewedRestaurantMatchStale(
      'La ligne d’achat source ou son attribution a changé. Relis achatsSources dans la fiche de cet article.'
    )
  }
  const { line } = position
  const purchase: PegolottiCatalogueProduct = {
    supplierId: source.order.supplierId,
    id: JSON.stringify([anchor.sourceId, anchor.lineId, anchor.fingerprint]),
    name: line.name,
    reference: line.reference,
    observedAt: source.order.date ?? '',
    unit: line.billingUnit,
    ...(line.gtin && { attributes: [{ name: 'GTIN', value: line.gtin }] })
  }
  const matched = readOrderCatalogueMatchEvidence(db, false, false)(source.order.supplierId, line)
  const row =
    matched.status === 'matched' &&
    db
      .prepare(`
    SELECT document FROM supplierCatalogueProducts WHERE supplierId = ? AND id = ?
  `)
      .get(source.order.supplierId, matched.productId)
  return {
    purchase,
    reference: row ? readPegolottiCatalogueProduct(row.document) : null
  }
}
