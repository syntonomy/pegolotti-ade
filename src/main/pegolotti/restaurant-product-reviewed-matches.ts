import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  storeRelationshipLinkKind,
  type PegolottiStoreProposalKind
} from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { catalogueStorePackQuantity } from './restaurant-purchase-packaging'
import { mergeRestaurantStoreProductGroup } from './restaurant-store-consolidation-write'
import { linkRestaurantStoreOffer } from './restaurant-store-links-write'
import { readProduct } from './restaurant-store-records'
import { acceptRestaurantProductProposal } from './restaurant-product-proposals'
import { catalogueProductGtins } from './supplier-catalogue-gtins'
import { readCataloguePack } from './supplier-catalogue-identity'
import { foldCatalogueText } from './supplier-catalogue'

export type ReviewedStoreMatch = {
  offer: PegolottiCatalogueProduct
  reference: PegolottiCatalogueProduct | null
  relationship: PegolottiStoreProposalKind
  unresolved?: string
  authorizedSuppliers: readonly PegolottiLiveSupplierId[]
}

export class ReviewedRestaurantMatchPending extends Error {}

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

function contradictoryIdentity(
  reference: PegolottiCatalogueProduct,
  offer: PegolottiCatalogueProduct,
  relationship: PegolottiStoreProposalKind
): string | null {
  const brand = (item: PegolottiCatalogueProduct) => foldCatalogueText(item.brand ?? '').trim()
  if (brand(reference) && brand(offer) && brand(reference) !== brand(offer)) {
    return 'Les marques publiées diffèrent : conserve une alternative distincte.'
  }
  const containsBrand = (name: string, value: string) =>
    foldCatalogueText(name)
      .replace(/[^\p{L}\p{N}]/gu, '')
      .includes(value.replace(/[^\p{L}\p{N}]/gu, ''))
  if (
    (brand(reference) && !brand(offer) && !containsBrand(offer.name, brand(reference))) ||
    (brand(offer) && !brand(reference) && !containsBrand(reference.name, brand(offer)))
  ) {
    return 'La marque commune n’est pas attestée dans les deux références ; conserve les articles distincts.'
  }
  const important = /^(?:composition|ingredients?|allergenes?|saveur|parfum|recette)$/u
  for (const fact of reference.attributes ?? []) {
    const key = foldCatalogueText(fact.name).trim()
    const compared = offer.attributes?.find(({ name }) => foldCatalogueText(name).trim() === key)
    if (
      important.test(key) &&
      compared &&
      foldCatalogueText(fact.value) !== foldCatalogueText(compared.value)
    ) {
      return `Les données publiées divergent sur ${fact.name}.`
    }
  }
  if (relationship === 'identique') {
    const sourcePack = readCataloguePack(reference)
    const targetPack = readCataloguePack(offer)
    if (
      sourcePack.conflictingCount ||
      targetPack.conflictingCount ||
      (sourcePack.form && targetPack.form && sourcePack.form !== targetPack.form) ||
      (sourcePack.units && targetPack.units && sourcePack.units !== targetPack.units) ||
      (sourcePack.measurement &&
        targetPack.measurement &&
        (sourcePack.measurement.unit !== targetPack.measurement.unit ||
          Math.abs(sourcePack.measurement.amount - targetPack.measurement.amount) > 0.000001))
    ) {
      return 'Les formats publiés diffèrent : examine le rapprochement comme autre conditionnement.'
    }
    const codes = catalogueProductGtins(reference)
    const compared = catalogueProductGtins(offer)
    if (codes.length && compared.length && !codes.some((code) => compared.includes(code))) {
      return 'Les codes-barres publiés ne désignent pas la même référence commerciale.'
    }
  }
  return null
}

function readCurrent(db: Database, observed: PegolottiCatalogueProduct) {
  const row = db
    .prepare(`SELECT document FROM supplierCatalogueProducts
    WHERE supplierId = ? AND id = ?`)
    .get(observed.supplierId, observed.id)
  const current = row && readPegolottiCatalogueProduct(row.document)
  if (!current || identitySnapshot(current) !== identitySnapshot(observed)) {
    throw new ReviewedRestaurantMatchPending(
      'Les informations du catalogue ont changé : relis les preuves avant de rapprocher.'
    )
  }
  return current
}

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
    throw new ReviewedRestaurantMatchPending(
      'Le rapprochement exige des références fournisseurs autorisées.'
    )
  }
  const candidate = db
    .prepare(`
    SELECT c.kind, c.disposition, c.withdrawnAt FROM restaurantProductProposalCandidates c
    JOIN restaurantProductProposalSets p ON p.uid = c.uid AND p.revision = c.revision
    WHERE c.uid = ? AND c.revision = ? AND p.productId = ?
      AND c.supplierId = ? AND c.supplierProductId = ?
  `)
    .get(uid, revision, productId, supplierId, supplierProductId)
  if (!candidate || candidate.kind !== match.relationship) {
    throw new ReviewedRestaurantMatchPending(
      'La proposition a changé : reprends la revue de cet article.'
    )
  }
  if (match.unresolved?.trim()) {
    throw new ReviewedRestaurantMatchPending(match.unresolved.trim())
  }
  let details = readProduct(db, productId)
  if (!details) {
    throw new ReviewedRestaurantMatchPending('Cet article n’est plus disponible dans Mon magasin.')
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
  const offer = readCurrent(db, match.offer)
  const quantity = catalogueStorePackQuantity(offer, details.product.unit)
  if (offer.availability === 'unavailable') {
    throw new ReviewedRestaurantMatchPending(
      'La disponibilité de cette référence reste à vérifier.'
    )
  }
  const defaultOfferLinkId = details.defaultOfferLinkId
  const referenceLink =
    details.offers.find((link) => link.id === defaultOfferLinkId) ??
    details.offers.find((link) => link.kind === 'exact')
  if (match.relationship !== 'alternative') {
    if (
      !match.reference ||
      !referenceLink ||
      referenceLink.supplierId !== match.reference.supplierId ||
      referenceLink.supplierProductId !== match.reference.id
    ) {
      throw new ReviewedRestaurantMatchPending(
        'Relis la référence de départ et ses preuves avant de confirmer l’identité.'
      )
    }
    const reference = readCurrent(db, match.reference)
    const contradiction = contradictoryIdentity(reference, offer, match.relationship)
    if (contradiction) {
      throw new ReviewedRestaurantMatchPending(contradiction)
    }
    const sourceQuantity = catalogueStorePackQuantity(reference, details.product.unit)
    if (
      match.relationship === 'identique' &&
      sourceQuantity !== null &&
      quantity !== null &&
      Math.abs(sourceQuantity - quantity) > 0.000001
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
        throw new ReviewedRestaurantMatchPending(
          'La fusion doit conserver les limites des fournisseurs autorisés.'
        )
      }
    }
    if (
      other &&
      !mergeRestaurantStoreProductGroup(db, details.product.id, [String(other.productId)], true)
    ) {
      throw new ReviewedRestaurantMatchPending(
        'La fusion conserve des stocks, préférences ou préparations distincts ; examine ces données avant de les réunir.'
      )
    }
    details = readProduct(db, details.product.id)!
  }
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
      ...(quantity !== null && { expectedPackQuantity: quantity })
    },
    'catalogue'
  )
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
