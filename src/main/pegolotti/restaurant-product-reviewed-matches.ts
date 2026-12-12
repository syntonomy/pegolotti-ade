import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  storeRelationshipLinkKind,
  type PegolottiStoreProposalKind
} from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import {
  readCurrentStoreMatchOffer,
  readStoreMatchReference,
  ReviewedRestaurantMatchStale
} from './restaurant-product-match-evidence'
import { followReplacementDefaultReference } from './restaurant-store-reference-history'
import { catalogueStorePackQuantity } from './restaurant-purchase-packaging'
import { attestedStorePackQuantity } from './restaurant-purchase-attested-pack'
import { mergeRestaurantStoreProductGroup } from './restaurant-store-consolidation-write'
import { linkRestaurantStoreOffer } from './restaurant-store-links-write'
import { readProduct } from './restaurant-store-records'
import { acceptRestaurantProductProposal } from './restaurant-product-proposal-review'
import {
  contradictoryStoreMatchIdentity,
  differentStoreUnitMeasure
} from './restaurant-product-match-identity'
import { areSeparatedRestaurantProducts } from './restaurant-product-merges'
import {
  readRestaurantReplacementRules,
  replacementRuleObjection
} from './restaurant-replacement-rules'
import { reservedRestaurantProductConversion } from './restaurant-product-conversion-reservations'
import {
  readPurchasedStoreMatchReference,
  type ReviewedStorePurchaseAnchor
} from './restaurant-product-purchase-anchor'

export type ReviewedStoreMatch = {
  offer: PegolottiCatalogueProduct
  reference: PegolottiCatalogueProduct | null
  purchase?: ReviewedStorePurchaseAnchor
  relationship: PegolottiStoreProposalKind
  unresolved?: string
  conversionReservation?: string
  authorizedSuppliers: readonly PegolottiLiveSupplierId[]
}

export class ReviewedRestaurantMatchPending extends Error {}

export function applyReviewedRestaurantMatch(
  db: Database,
  productId: string,
  uid: string,
  revision: number,
  match: ReviewedStoreMatch
) {
  const { supplierId, id: supplierProductId } = match.offer
  if (
    !match.authorizedSuppliers.includes(supplierId) ||
    (match.reference && !match.authorizedSuppliers.includes(match.reference.supplierId))
  ) {
    throw new Error('Le rapprochement exige des références fournisseurs autorisées.')
  }
  const candidate = db
    .prepare(`
    SELECT c.kind, c.disposition, c.withdrawnAt, c.evidence, c.conversionReservation FROM restaurantProductProposalCandidates c
    JOIN restaurantProductProposalSets p ON p.uid = c.uid AND p.revision = c.revision
    WHERE c.uid = ? AND c.revision = ? AND p.productId = ?
      AND c.supplierId = ? AND c.supplierProductId = ?
  `)
    .get(uid, revision, productId, supplierId, supplierProductId)
  if (!candidate || candidate.kind !== match.relationship) {
    throw new ReviewedRestaurantMatchStale(
      'La proposition a changé : reprends la revue de cet article.'
    )
  }
  if (match.unresolved?.trim()) {
    throw new ReviewedRestaurantMatchPending(match.unresolved.trim())
  }
  let details = readProduct(db, productId)
  if (!details) {
    throw new ReviewedRestaurantMatchStale(
      'Cet article n’est plus disponible dans Mon magasin. Relis les articles avant de reprendre.'
    )
  }
  const canonicalProductId = details.product.id
  const declined = db
    .prepare(`
    SELECT 1 FROM restaurantProductProposalCandidates c
    JOIN restaurantProductProposalSets p ON p.uid = c.uid
    WHERE COALESCE((SELECT mergedInto FROM restaurantProducts WHERE id = p.productId), p.productId) = ?
      AND c.supplierId = ? AND c.supplierProductId = ?
      AND (c.disposition IS NOT NULL OR c.withdrawnAt IS NOT NULL)
  `)
    .get(details.product.id, supplierId, supplierProductId)
  const previous = [...details.offers, ...details.history].filter(
    (link) => link.supplierId === supplierId && link.supplierProductId === supplierProductId
  )
  if (
    declined ||
    (previous.some((link) => link.endedAt !== null) &&
      !previous.some((link) => link.endedAt === null))
  ) {
    throw new ReviewedRestaurantMatchPending(
      'Un choix précédent du restaurateur protège cette référence ; il est conservé.'
    )
  }
  if (
    previous.some(
      (link) =>
        link.endedAt === null &&
        link.provenance === 'manual' &&
        storeRelationshipLinkKind(match.relationship) !== link.kind
    )
  ) {
    throw new ReviewedRestaurantMatchPending(
      'Le type de lien choisi par le restaurateur est conservé.'
    )
  }
  const offer = readCurrentStoreMatchOffer(db, match.offer)
  const conversionReservation =
    reservedRestaurantProductConversion(candidate) || match.conversionReservation?.trim()
  const catalogueQuantity = conversionReservation
    ? null
    : catalogueStorePackQuantity(offer, details.product.unit)
  if (offer.availability === 'unavailable') {
    throw new ReviewedRestaurantMatchPending(
      'La disponibilité de cette référence reste à vérifier.'
    )
  }
  const observedReference = match.reference
  const referenceLink =
    observedReference &&
    details.offers.find(
      (link) =>
        link.kind === 'exact' &&
        link.supplierId === observedReference.supplierId &&
        link.supplierProductId === observedReference.id
    )
  const ruleObjection =
    match.relationship === 'alternative' &&
    replacementRuleObjection(readRestaurantReplacementRules(db), match.reference, offer)
  if (ruleObjection) {
    throw new ReviewedRestaurantMatchPending(ruleObjection)
  }
  if (match.relationship !== 'alternative') {
    const purchased = match.purchase
      ? readPurchasedStoreMatchReference(
          db,
          details.product.id,
          match.purchase,
          match.authorizedSuppliers
        )
      : null
    const reference =
      match.reference && referenceLink
        ? readStoreMatchReference(db, match.reference, referenceLink)
        : purchased?.reference
    if (!reference) {
      if (purchased) {
        throw new ReviewedRestaurantMatchPending(
          'Retrouve la référence exacte ou le GTIN de cet achat dans son catalogue avant de créer le premier lien.'
        )
      }
      throw new ReviewedRestaurantMatchStale(
        'Relis la référence de départ ou le sélecteur d’achat avant de confirmer l’identité.'
      )
    }
    if (
      !referenceLink &&
      !details.offers.some((link) => link.kind === 'exact') &&
      (offer.supplierId !== reference.supplierId || offer.id !== reference.id)
    ) {
      throw new ReviewedRestaurantMatchPending(
        'Crée d’abord le lien exact de la référence identifiée chez le fournisseur de cet achat, puis rapproche les autres fournisseurs.'
      )
    }
    const contradiction =
      (purchased && contradictoryStoreMatchIdentity(purchased.purchase, reference, 'identique')) ||
      contradictoryStoreMatchIdentity(reference, offer, match.relationship)
    if (contradiction) {
      throw new ReviewedRestaurantMatchPending(contradiction)
    }
    const sourceQuantity = catalogueStorePackQuantity(reference, details.product.unit)
    if (
      match.relationship === 'identique' &&
      sourceQuantity !== null &&
      catalogueQuantity !== null &&
      Math.abs(sourceQuantity - catalogueQuantity) > 0.000001
    ) {
      throw new ReviewedRestaurantMatchPending(
        'Les quantités par colis doivent être attestées et le conditionnement correctement classé.'
      )
    }
    const other = db
      .prepare(`
      SELECT productId FROM restaurantProductOffers WHERE supplierId = ? AND supplierProductId = ?
      AND kind = 'exact' AND endedAt IS NULL AND productId <> ?
    `)
      .get(supplierId, supplierProductId, canonicalProductId)
    if (other) {
      const source = readProduct(db, String(other.productId))
      if (
        !source ||
        [...source.offers, ...source.history].some(
          (link) => !match.authorizedSuppliers.includes(link.supplierId)
        ) ||
        db
          .prepare(`SELECT 1 FROM restaurantPurchaseProductKeys
          WHERE productId = ? AND supplierId IS NOT NULL
            AND supplierId NOT IN (SELECT value FROM json_each(?)) LIMIT 1
        `)
          .get(String(other.productId), JSON.stringify(match.authorizedSuppliers))
      ) {
        throw new Error('La fusion doit conserver les limites des fournisseurs autorisés.')
      }
      if (areSeparatedRestaurantProducts(db, canonicalProductId, String(other.productId))) {
        throw new ReviewedRestaurantMatchPending(
          'Le restaurateur a séparé ces deux articles ; ils restent distincts.'
        )
      }
      const measure = differentStoreUnitMeasure(reference, offer)
      if (measure) {
        throw new ReviewedRestaurantMatchPending(measure)
      }
    }
    if (
      other &&
      !mergeRestaurantStoreProductGroup(db, details.product.id, [String(other.productId)], true, {
        origin: 'review',
        reason: String(candidate.evidence)
      })
    ) {
      throw new ReviewedRestaurantMatchPending(
        'La fusion conserve des stocks, préférences ou préparations distincts ; examine ces données avant de les réunir.'
      )
    }
    details = readProduct(db, details.product.id)!
  }
  const manual =
    conversionReservation &&
    details.offers.find(
      (link) =>
        link.supplierId === supplierId &&
        link.supplierProductId === supplierProductId &&
        link.provenance === 'manual' &&
        !link.packagingChanged
    )
  const attestedQuantity =
    catalogueQuantity === null
      ? attestedStorePackQuantity(
          [...details.offers, ...details.history],
          offer,
          details.product.unit
        )
      : null
  const quantity = manual ? manual.quantityPerPack : (catalogueQuantity ?? attestedQuantity)
  linkRestaurantStoreOffer(
    db,
    details,
    {
      productId: details.product.id,
      supplierId,
      supplierProductId,
      kind: storeRelationshipLinkKind(match.relationship),
      relationship: match.relationship,
      quantityPerPack: quantity,
      ...(!manual && catalogueQuantity !== null && { expectedPackQuantity: catalogueQuantity })
    },
    'catalogue'
  )
  if (match.relationship === 'identique' && referenceLink) {
    followReplacementDefaultReference(db, details.product.id, referenceLink, offer)
  }
  for (const link of readProduct(db, details.product.id)!.offers) {
    if (!match.authorizedSuppliers.includes(link.supplierId)) {
      continue
    }
    acceptRestaurantProductProposal(
      db,
      {
        productId: details.product.id,
        supplierId: link.supplierId,
        supplierProductId: link.supplierProductId,
        kind: link.kind,
        quantityPerPack: link.quantityPerPack
      },
      link.id,
      true
    )
  }
  return {
    supplierId,
    supplierProductId,
    productId: details.product.id,
    quantityPerPack: quantity,
    ...(quantity === null && {
      verification:
        'Identité rapprochée ; unité vendue ou quantité par colis à attester avant comparaison de prix.'
    })
  }
}
