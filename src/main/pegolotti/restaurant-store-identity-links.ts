import { randomUUID } from 'node:crypto'
import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiStoreUnit } from '../../shared/pegolotti-restaurant-store'
import { isSameStoreOfferPackaging } from '../../shared/pegolotti-store-offer-packaging'
import type Database from '../sqlite/sync-database'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { catalogueStorePackQuantity } from './restaurant-purchase-packaging'
import { isVisibleStoreProduct } from './restaurant-store-records'
import { readCatalogueIdentityRelations } from './supplier-catalogue-identity'
import { foldCatalogueText } from './supplier-catalogue'
import { hasRestaurantCommercialProductConflict } from './restaurant-product-commercial-identity'

export function linkVerifiedCatalogueReferences(
  db: Database,
  supplierIds: readonly PegolottiLiveSupplierId[],
  linkedAt: string
): void {
  const imports = db.prepare('SELECT supplierId, status FROM supplierCatalogueImports').all()
  const supplied = new Set(supplierIds)
  const settled = imports.flatMap(({ supplierId, status }) =>
    status === 'complete' && isPegolottiLiveSupplierId(supplierId) && supplied.has(supplierId)
      ? [supplierId]
      : []
  )
  if (
    !settled.length ||
    imports.some(
      ({ supplierId, status }) =>
        isPegolottiLiveSupplierId(supplierId) && supplied.has(supplierId) && status === 'running'
    )
  ) {
    return
  }
  const referenceOffers = db
    .prepare(`
    SELECT product.id, product.name, product.searchName, product.unit, link.id AS referenceLinkId,
      link.supplierId, link.quantityPerPack, link.offerWhenLinked, offer.document
    FROM restaurantProductDefaultReferences AS selected
    JOIN restaurantProducts AS product ON product.id = selected.productId
    JOIN restaurantProductOffers AS link ON link.id = selected.offerLinkId
    JOIN supplierCatalogueProducts AS offer ON offer.supplierId = link.supplierId
      AND offer.id = link.supplierProductId
    WHERE selected.endedAt IS NULL AND product.mergedInto IS NULL
      AND link.kind = 'exact' AND link.endedAt IS NULL AND link.quantityPerPack IS NOT NULL
      AND link.supplierId IN (SELECT value FROM json_each(?))
  `)
    .all(JSON.stringify(settled))
  const mayLink = db.prepare(`
    SELECT 1 WHERE NOT EXISTS (
      SELECT 1 FROM restaurantProductOffers
      WHERE supplierId = ? AND supplierProductId = ?
        AND (endedAt IS NULL OR kind = 'exact' OR productId = ?)
    ) AND NOT EXISTS (
      SELECT 1 FROM restaurantProductProposalCandidates AS candidate
      JOIN restaurantProductProposalSets AS proposal ON proposal.uid = candidate.uid
      WHERE candidate.supplierId = ? AND candidate.supplierProductId = ?
        AND COALESCE((SELECT mergedInto FROM restaurantProducts WHERE id = proposal.productId), proposal.productId) = ? AND (candidate.revision = proposal.revision
          OR candidate.disposition IS NOT NULL OR candidate.withdrawnAt IS NOT NULL)
    )
  `)
  const insert = db.prepare(`
    INSERT INTO restaurantProductOffers
      (id, productId, supplierId, supplierProductId, kind, relationship, quantityPerPack,
       linkedAt, offerWhenLinked, provenance, referenceLinkId)
    VALUES (?, ?, ?, ?, 'exact', ?, ?, ?, ?, 'catalogue', ?)
  `)
  const candidates = new Map<
    string,
    {
      productId: string
      referenceLinkId: string
      relation: ReturnType<typeof readCatalogueIdentityRelations>[number]
      quantity: number
    } | null
  >()
  for (const row of referenceOffers) {
    if (!isVisibleStoreProduct(row)) {
      continue
    }
    const source = readPegolottiCatalogueProduct(row.document)
    const reference = readPegolottiCatalogueProduct(row.offerWhenLinked)
    const unit = row.unit as PegolottiStoreUnit
    if (
      foldCatalogueText(source.name) !== foldCatalogueText(reference.name) ||
      foldCatalogueText(source.brand ?? '') !== foldCatalogueText(reference.brand ?? '') ||
      !isSameStoreOfferPackaging(source, reference) ||
      catalogueStorePackQuantity(source, unit) !== row.quantityPerPack
    ) {
      continue
    }
    const productId = String(row.id)
    for (const relation of readCatalogueIdentityRelations(db, source, settled)) {
      const { offer, relationship } = relation
      const quantity = catalogueStorePackQuantity(offer, unit)
      if (
        offer.availability === 'unavailable' ||
        hasRestaurantCommercialProductConflict(db, productId, offer, unit) ||
        quantity === null ||
        (quantity === row.quantityPerPack) !== (relationship === 'identique') ||
        !mayLink.get(offer.supplierId, offer.id, productId, offer.supplierId, offer.id, productId)
      ) {
        continue
      }
      const key = JSON.stringify([offer.supplierId, offer.id])
      candidates.set(
        key,
        candidates.has(key)
          ? null
          : { productId, referenceLinkId: String(row.referenceLinkId), relation, quantity }
      )
    }
  }
  for (const candidate of candidates.values()) {
    if (!candidate) {
      continue
    }
    const {
      productId,
      referenceLinkId,
      relation: { offer, relationship },
      quantity
    } = candidate
    insert.run(
      randomUUID(),
      productId,
      offer.supplierId,
      offer.id,
      relationship,
      quantity,
      linkedAt,
      JSON.stringify(offer),
      referenceLinkId
    )
  }
}
