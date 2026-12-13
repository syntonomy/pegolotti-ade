import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiStoreOfferLink } from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import { readPegolottiCatalogueProduct } from './product-measurements'

export class ReviewedRestaurantMatchStale extends Error {
  readonly code = 'PEGOLOTTI_STORE_MATCH_STALE'
  constructor(
    message = 'Les données ont changé pendant le rapprochement. Relis l’article et les catalogues, puis reprends le même rapprochement ; ce n’est pas une ambiguïté du produit.'
  ) {
    super(message)
    this.name = 'ReviewedRestaurantMatchStale'
  }
}

function identitySnapshot(offer: PegolottiCatalogueProduct): string {
  return JSON.stringify([
    offer.name,
    offer.brand,
    offer.reference,
    offer.format,
    offer.packaging,
    offer.unit,
    offer.variant,
    offer.identity,
    offer.attributes,
    offer.measurements,
    offer.qualityIssues,
    offer.category,
    offer.description
  ])
}

function currentOffer(db: Database, observed: PegolottiCatalogueProduct) {
  const row = db
    .prepare(`SELECT document FROM supplierCatalogueProducts
    WHERE supplierId = ? AND id = ?`)
    .get(observed.supplierId, observed.id)
  return row ? readPegolottiCatalogueProduct(row.document) : null
}

export function readCurrentStoreMatchOffer(db: Database, observed: PegolottiCatalogueProduct) {
  const current = currentOffer(db, observed)
  if (!current || identitySnapshot(current) !== identitySnapshot(observed)) {
    throw new ReviewedRestaurantMatchStale()
  }
  return current
}

export function readStoreMatchReference(
  db: Database,
  observed: PegolottiCatalogueProduct,
  link: PegolottiStoreOfferLink
) {
  if (currentOffer(db, observed)) {
    return readCurrentStoreMatchOffer(db, observed)
  }
  const historical = link.offerWhenLinked
  if (
    link.endedAt !== null ||
    historical.supplierId !== observed.supplierId ||
    historical.id !== observed.id ||
    JSON.stringify(historical) !== JSON.stringify(observed)
  ) {
    throw new ReviewedRestaurantMatchStale(
      'La référence historique a changé. Relis l’article et son instantané avant de reprendre le rapprochement.'
    )
  }
  return historical
}
