import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiStoreOfferLink,
  PegolottiStoreUnit
} from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import { packagingEvidence } from './supplier-document-price-evidence'
import { packIdentity, purchasePackSize } from './restaurant-purchase-packaging'
import { readProduct } from './restaurant-store-records'

// Whole-pack quantity written on the offer ("33CL X24", "2.5KG X4"); every readable source must agree.
export function namedStorePackQuantity(
  offer: PegolottiCatalogueProduct,
  unit: PegolottiStoreUnit
): number | null {
  const packs = [offer.name, offer.packaging, offer.format].flatMap((value) => {
    const evidence = value ? packagingEvidence(value) : null
    return evidence ? [evidence] : []
  })
  if (!packs.length || new Set(packs.map(packIdentity)).size !== 1) {
    return null
  }
  const pack = purchasePackSize(packs[0]!)
  return pack.amount !== null &&
    pack.unit === unit &&
    (unit !== 'piece' || Number.isInteger(pack.amount))
    ? pack.amount
    : null
}

// A purchased or owner-entered quantity that matches the named pack proves the price covers the whole pack.
export function purchaseAttestedPackQuantity(
  links: readonly PegolottiStoreOfferLink[],
  offer: PegolottiCatalogueProduct,
  unit: PegolottiStoreUnit
): number | null {
  const named = namedStorePackQuantity(offer, unit)
  return named !== null &&
    links.some(
      (link) =>
        link.supplierId === offer.supplierId &&
        link.supplierProductId === offer.id &&
        (link.provenance === 'purchase' || link.provenance === 'manual') &&
        link.quantityPerPack !== null &&
        Math.abs(link.quantityPerPack - named) <= 0.000001
    )
    ? named
    : null
}

export function restorePurchaseAttestedPackQuantities(
  db: Database,
  suppliers: readonly PegolottiLiveSupplierId[]
): number {
  if (!suppliers.length) {
    return 0
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const candidates = db
      .prepare(`
      SELECT link.id, link.productId FROM restaurantProductOffers link
      WHERE link.endedAt IS NULL AND link.provenance = 'catalogue' AND link.quantityPerPack IS NULL
        AND link.supplierId IN (SELECT value FROM json_each(?))
        AND EXISTS (
          SELECT 1 FROM restaurantProductOffers source
          WHERE source.productId = link.productId AND source.supplierId = link.supplierId
            AND source.supplierProductId = link.supplierProductId
            AND source.provenance IN ('purchase', 'manual') AND source.quantityPerPack IS NOT NULL
        )
    `)
      .all(JSON.stringify(suppliers))
    let restored = 0
    for (const candidate of candidates) {
      const details = readProduct(db, String(candidate.productId))
      const link = details?.offers.find(({ id }) => id === candidate.id)
      if (!details || !link?.offer || link.packagingChanged) {
        continue
      }
      const quantity = purchaseAttestedPackQuantity(
        [...details.offers, ...details.history],
        link.offer,
        details.product.unit
      )
      if (quantity !== null) {
        restored += Number(
          db
            .prepare(`UPDATE restaurantProductOffers SET quantityPerPack = ?
          WHERE id = ? AND endedAt IS NULL AND quantityPerPack IS NULL`)
            .run(quantity, link.id).changes
        )
      }
    }
    db.exec('COMMIT')
    return restored
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
