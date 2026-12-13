import type { PegolottiLiveSupplierId, PegolottiOrderLine } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { purchaseProductKey } from './restaurant-purchase-identity'
import {
  packIdentity,
  purchasePackSize,
  restaurantPurchasePacks
} from './restaurant-purchase-packaging'
import { readRestaurantPurchaseProductCandidates } from './restaurant-purchase-product-candidates'
import { canonicalRestaurantProductId, createStoreProduct } from './restaurant-store-records'
import { foldCatalogueText } from './supplier-catalogue'
import { readOrderCatalogueMatches } from './supplier-order-catalogue'
import type { SupplierOrderCatalogueCase } from './supplier-order-catalogue-evidence'
import type { SupplierOrderCatalogueCaseResult } from './supplier-order-catalogue-case-result-contract'

export function readRestaurantPurchaseProductSelection(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  line: PegolottiOrderLine
) {
  const match = readOrderCatalogueMatches(db)(supplierId, line)
  const document =
    match.status === 'matched'
      ? db
          .prepare('SELECT document FROM supplierCatalogueProducts WHERE supplierId = ? AND id = ?')
          .get(supplierId, match.productId)?.document
      : null
  const offer = typeof document === 'string' ? readPegolottiCatalogueProduct(document) : null
  const packs = restaurantPurchasePacks(line, offer)
  const visible =
    packs.document &&
    packs.catalogue &&
    packIdentity(packs.document) !== packIdentity(packs.catalogue)
      ? null
      : offer
  const pack = packs.document ?? (visible ? packs.catalogue : null)
  const { unit } = purchasePackSize(pack)
  return {
    unit,
    candidates: readRestaurantPurchaseProductCandidates(db, {
      line,
      offer: visible,
      unit: pack ? unit : null
    })
  }
}

export function resolveRestaurantPurchaseProduct(
  db: Database,
  current: SupplierOrderCatalogueCase,
  result: Extract<SupplierOrderCatalogueCaseResult, { kind: 'store-product' }>
): boolean {
  if (current.articleId || !current.storeCandidates?.length) {
    return false
  }
  const identity = purchaseProductKey(current.supplierId, current.line)
  if (
    identity !== current.purchaseIdentity ||
    db.prepare('SELECT 1 FROM restaurantPurchaseProductKeys WHERE identity = ?').get(identity)
  ) {
    return false
  }
  const actual = readRestaurantPurchaseProductSelection(db, current.supplierId, current.line)
  let productId: string
  if (result.target.kind === 'existing') {
    productId = canonicalRestaurantProductId(db, result.target.productId)
    if (
      !actual.candidates.some((candidate) => candidate.productId === productId) ||
      !current.storeCandidates.some((candidate) => candidate.productId === productId)
    ) {
      return false
    }
  } else {
    const existing = new Set(
      db
        .prepare('SELECT id FROM restaurantProducts WHERE unit = ?')
        .all(result.target.unit)
        .map(({ id }) => String(id))
    )
    const created = createStoreProduct(db, result.target)
    productId = created.id
    if (!existing.has(productId)) {
      db.prepare(
        "UPDATE restaurantProducts SET nameOrigin = 'purchase', searchName = ? WHERE id = ?"
      ).run(`${foldCatalogueText(created.name)}\u001f${productId}`, productId)
    }
  }
  db.prepare(
    'INSERT INTO restaurantPurchaseProductKeys(identity, productId, supplierId) VALUES (?, ?, ?)'
  ).run(identity, productId, current.supplierId)
  db.prepare(`INSERT INTO supplierOrderCatalogueChanges
    SELECT DISTINCT supplierId, orderId FROM supplierOrderCatalogueCases
    WHERE current = 1 AND supplierId = ? AND json_extract(evidenceJson, '$.purchaseIdentity') = ?
      AND coalesce(json_array_length(evidenceJson, '$.storeCandidates'), 0) > 0
    ON CONFLICT (supplierId, orderId) DO NOTHING`).run(current.supplierId, identity)
  return true
}
