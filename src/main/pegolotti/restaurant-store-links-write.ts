import { randomUUID } from 'node:crypto'
import {
  PEGOLOTTI_STORE_ALTERNATIVE_COMMENT_LIMIT,
  storeLinkRelationship,
  storeRelationshipLinkKind,
  type PegolottiStoreOfferInput,
  type PegolottiStoreProductDetails
} from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { catalogueStorePackQuantity } from './restaurant-purchase-packaging'
import { requireRestaurantProductProposal } from './restaurant-product-proposal-review'
import { acceptRestaurantProductProposal } from './restaurant-product-proposals'
import {
  closeDefaultReference,
  selectSingleDefaultReferences,
  writeDefaultReference
} from './restaurant-store-reference-history'

export function linkRestaurantStoreOffer(
  db: Database,
  product: PegolottiStoreProductDetails,
  request: PegolottiStoreOfferInput,
  provenance: 'manual' | 'catalogue' = 'manual'
): void {
  const input = { ...request, productId: product.product.id }
  const { productId, supplierId, supplierProductId, kind, quantityPerPack } = input
  const proposal = requireRestaurantProductProposal(db, input)
  if (proposal?.replay) {
    return
  }
  const sameOffer = product.offers.find(
    (link) =>
      !link.endedAt &&
      link.supplierId === supplierId &&
      link.supplierProductId === supplierProductId
  )
  const relationship = storeLinkRelationship({
    kind,
    relationship:
      input.relationship ??
      proposal?.relationship ??
      (sameOffer?.kind === kind ? sameOffer.relationship : undefined)
  })
  if (storeRelationshipLinkKind(relationship) !== kind) {
    throw new Error('Le lien et le type de rapprochement doivent correspondre.')
  }
  const usageComment =
    kind === 'alternative'
      ? cleanAlternativeComment(input.usageComment ?? sameOffer?.usageComment ?? '')
      : null
  if (kind !== 'alternative' && input.usageComment?.trim()) {
    throw new Error('Ce commentaire est réservé aux alternatives.')
  }
  if (
    quantityPerPack !== null &&
    product.product.unit === 'piece' &&
    !Number.isInteger(quantityPerPack)
  ) {
    throw new Error('Indique un nombre entier de pièces par colis.')
  }
  const offer = db
    .prepare(`
    SELECT document FROM supplierCatalogueProducts WHERE supplierId = ? AND id = ?
  `)
    .get(supplierId, supplierProductId)
  if (!offer) {
    throw new Error('Cette référence est absente du catalogue actuel.')
  }
  if (
    input.expectedPackQuantity !== undefined &&
    input.expectedPackQuantity !==
      catalogueStorePackQuantity(
        readPegolottiCatalogueProduct(offer.document),
        product.product.unit
      )
  ) {
    throw new Error('Le colisage a changé dans le catalogue. Ouvre la référence de nouveau.')
  }
  if (
    sameOffer?.kind === kind &&
    storeLinkRelationship(sameOffer) === relationship &&
    (sameOffer.provenance === provenance ||
      (provenance === 'catalogue' && sameOffer.provenance !== 'catalogue')) &&
    !sameOffer.packagingChanged &&
    sameOffer.quantityPerPack === quantityPerPack &&
    (sameOffer.usageComment ?? null) === usageComment
  ) {
    acceptRestaurantProductProposal(db, input, sameOffer.id, provenance === 'catalogue')
    return
  }
  if (
    kind === 'exact' &&
    db
      .prepare(`
    SELECT 1 FROM restaurantProductOffers WHERE supplierId = ? AND supplierProductId = ?
      AND endedAt IS NULL AND kind = 'exact' AND productId <> ?
  `)
      .get(supplierId, supplierProductId, productId)
  ) {
    throw new Error(
      'Cette référence est déjà liée comme produit identique à un autre article du magasin.'
    )
  }
  const linkedAt = new Date().toISOString()
  const linkId = randomUUID()
  if (sameOffer) {
    db.prepare('UPDATE restaurantProductOffers SET endedAt = ? WHERE id = ?').run(
      linkedAt,
      sameOffer.id
    )
  }
  db.prepare(`
    INSERT INTO restaurantProductOffers
      (id, productId, supplierId, supplierProductId, kind, relationship, quantityPerPack,
       linkedAt, offerWhenLinked, usageComment, referenceLinkId, provenance)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    linkId,
    productId,
    supplierId,
    supplierProductId,
    kind,
    relationship,
    quantityPerPack,
    linkedAt,
    String(offer.document),
    usageComment,
    product.defaultOfferLinkId ?? null,
    provenance
  )
  if (sameOffer && sameOffer.id === product.defaultOfferLinkId) {
    if (kind === 'exact') {
      writeDefaultReference(db, productId, linkId, linkedAt)
    } else {
      closeDefaultReference(db, productId, linkedAt)
      selectSingleDefaultReferences(db, linkedAt, productId)
    }
  } else {
    selectSingleDefaultReferences(db, linkedAt, productId)
  }
  acceptRestaurantProductProposal(db, input, linkId, provenance === 'catalogue')
}

export function cleanAlternativeComment(comment: string): string | null {
  const value = comment.trim()
  if (value.length > PEGOLOTTI_STORE_ALTERNATIVE_COMMENT_LIMIT) {
    throw new Error('Le commentaire doit faire au plus 500 caractères.')
  }
  return value || null
}
