import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiStoreOfferLink,
  PegolottiStoreUnit
} from '../../shared/pegolotti-restaurant-store'
import { isSameStoreOfferPackaging } from '../../shared/pegolotti-store-offer-packaging'
import type Database from '../sqlite/sync-database'
import { foldCatalogueText } from './supplier-catalogue'
import { packagingEvidence } from './supplier-document-price-evidence'
import { packIdentity, purchasePackSize } from './restaurant-purchase-packaging'
import { readProduct } from './restaurant-store-records'

const sameQuantity = (left: number, right: number) => Math.abs(left - right) <= 0.000001

// Whole pack written on the offer ("33CL X24", "2.5KG X4"); every readable source must agree.
function namedStorePack(offer: PegolottiCatalogueProduct, unit: PegolottiStoreUnit) {
  const packs = [offer.name, offer.packaging, offer.format].flatMap((value) => {
    const evidence = value ? packagingEvidence(value) : null
    return evidence ? [evidence] : []
  })
  if (!packs.length || new Set(packs.map(packIdentity)).size !== 1) {
    return null
  }
  const pack = purchasePackSize(packs[0]!)
  return pack.amount !== null &&
    pack.pieces !== null &&
    pack.unit === unit &&
    (unit !== 'piece' || Number.isInteger(pack.amount))
    ? { amount: pack.amount, pieces: pack.pieces }
    : null
}

// Easy CMD prices one sale lot ("Conditionnement par"); a lot equal to the named count prices the whole pack.
function saleLotCoversPack(offer: PegolottiCatalogueProduct, pieces: number): boolean {
  const lots = (offer.attributes ?? []).filter(
    ({ name }) => foldCatalogueText(name).trim() === 'conditionnement par'
  )
  return pieces > 1 && lots.length === 1 && Number(lots[0]!.value.trim()) === pieces
}

// The named pack is proven priced whole by a matching sale lot, or by a purchased or owner-entered quantity.
export function attestedStorePackQuantity(
  links: readonly PegolottiStoreOfferLink[],
  offer: PegolottiCatalogueProduct,
  unit: PegolottiStoreUnit
): number | null {
  const named = namedStorePack(offer, unit)
  return named !== null &&
    (saleLotCoversPack(offer, named.pieces) ||
      links.some(
        (link) =>
          link.supplierId === offer.supplierId &&
          link.supplierProductId === offer.id &&
          (link.provenance === 'purchase' || link.provenance === 'manual') &&
          link.quantityPerPack !== null &&
          sameQuantity(link.quantityPerPack, named.amount)
      ))
    ? named.amount
    : null
}

// A purchase link that kept one unit of a lot-priced pack (Khadispal "33CL X24" at 0.33 l).
function singleUnitPurchaseCorrection(
  offer: PegolottiCatalogueProduct,
  quantity: number,
  unit: PegolottiStoreUnit
): number | null {
  const named = namedStorePack(offer, unit)
  return named &&
    saleLotCoversPack(offer, named.pieces) &&
    sameQuantity(quantity * named.pieces, named.amount)
    ? named.amount
    : null
}

export function restoreAttestedPackQuantities(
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
      SELECT link.id, link.productId, link.quantityPerPack FROM restaurantProductOffers link
      WHERE link.endedAt IS NULL AND link.supplierId IN (SELECT value FROM json_each(?))
        AND ((link.provenance = 'catalogue' AND link.quantityPerPack IS NULL)
          OR (link.provenance = 'purchase' AND link.quantityPerPack IS NOT NULL))
      ORDER BY link.provenance DESC
    `)
      .all(JSON.stringify(suppliers))
    let restored = 0
    for (const candidate of candidates) {
      const details = readProduct(db, String(candidate.productId))
      const link = details?.offers.find(({ id }) => id === candidate.id)
      if (
        !details ||
        !link?.offer ||
        !isSameStoreOfferPackaging(link.offer, link.offerWhenLinked)
      ) {
        continue
      }
      const stored =
        typeof candidate.quantityPerPack === 'number' ? candidate.quantityPerPack : null
      const quantity =
        stored === null
          ? attestedStorePackQuantity(
              [...details.offers, ...details.history],
              link.offer,
              details.product.unit
            )
          : singleUnitPurchaseCorrection(link.offer, stored, details.product.unit)
      if (quantity !== null) {
        restored += Number(
          db
            .prepare(`UPDATE restaurantProductOffers SET quantityPerPack = ?
          WHERE id = ? AND endedAt IS NULL AND quantityPerPack IS ?`)
            .run(quantity, link.id, stored).changes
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
