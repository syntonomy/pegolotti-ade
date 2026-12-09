import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiStoreComparisonCandidate,
  PegolottiStoreProductDetails
} from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { catalogueStorePackQuantity } from './restaurant-purchase-packaging'
import { catalogueProductTerms as productTerms } from './catalogue-product-terms'
import { readCatalogueIdentityRelations } from './supplier-catalogue-identity'

export function readStoreComparisonCandidates(
  db: Database,
  details: PegolottiStoreProductDetails,
  supplierIds: readonly PegolottiLiveSupplierId[]
): PegolottiStoreComparisonCandidate[] {
  const reference =
    details.offers.find(({ id }) => id === details.defaultOfferLinkId) ??
    details.offers.find(({ kind }) => kind === 'exact')
  const source = reference?.offer ?? reference?.offerWhenLinked
  const refusals = db
    .prepare(`
    SELECT DISTINCT candidate.supplierId, candidate.supplierProductId
    FROM restaurantProductProposalSets AS proposal
    JOIN restaurantProductProposalCandidates AS candidate ON candidate.uid = proposal.uid
    WHERE COALESCE((SELECT mergedInto FROM restaurantProducts WHERE id = proposal.productId), proposal.productId) = ?
      AND candidate.disposition = 'rejected'
  `)
    .all(details.product.id)
  const hidden = new Set(
    [...details.offers, ...details.history, ...refusals].map(({ supplierId, supplierProductId }) =>
      JSON.stringify([supplierId, supplierProductId])
    )
  )
  const sameIdentity = source ? readCatalogueIdentityRelations(db, source, supplierIds) : []
  const name = source?.name ?? details.product.name
  const categoryTerms = new Set(productTerms(source?.category ?? ''))
  const terms = productTerms(name, source?.brand)
    .sort((a, b) => Number(categoryTerms.has(b)) - Number(categoryTerms.has(a)))
    .slice(0, 4)
  const cutSize = name.match(/\b\d{1,2}\/\d{1,2}\b/u)?.[0] ?? null
  if (!sameIdentity.length && !terms.length) {
    return []
  }
  const similarLabels = terms.length
    ? db.prepare(`
    SELECT document FROM supplierCatalogueProducts WHERE supplierId = ?
      AND (${terms.map(() => 'instr(label, ?) > 0').join(' OR ')})
    ORDER BY (instr(label, ?) > 0) DESC, label, id LIMIT 80
  `)
    : null

  const candidates: PegolottiStoreComparisonCandidate[] = []
  for (const supplierId of supplierIds) {
    const byIdentity = sameIdentity
      .filter(({ offer }) => offer.supplierId === supplierId)
      .map((item) => ({
        ...item,
        score: Number.POSITIVE_INFINITY
      }))
    const byName = (similarLabels?.all(supplierId, ...terms, cutSize) ?? []).map(({ document }) => {
      const offer = readPegolottiCatalogueProduct(document)
      const tokens = productTerms(offer.name, offer.brand)
      const shared = terms.filter((token) => tokens.includes(token))
      return {
        offer,
        reason: 'similar-name' as const,
        relationship: 'alternative' as const,
        score:
          shared.length >= 2 || (terms[0] && shared.includes(terms[0]))
            ? shared.length / new Set([...terms, ...tokens]).size +
              Number(cutSize !== null && offer.name.match(/\b\d{1,2}\/\d{1,2}\b/u)?.[0] === cutSize)
            : 0
      }
    })
    let count = 0
    for (const { offer, reason, score, relationship } of [
      ...byIdentity,
      ...byName.sort((a, b) => b.score - a.score)
    ]) {
      const key = JSON.stringify([supplierId, offer.id])
      if (!score || offer.availability === 'unavailable' || hidden.has(key)) {
        continue
      }
      hidden.add(key)
      const quantityPerPack = catalogueStorePackQuantity(offer, details.product.unit)
      candidates.push({ offer, reason, relationship, quantityPerPack })
      count += 1
      if (count === 4) {
        break
      }
    }
  }
  return candidates
}
