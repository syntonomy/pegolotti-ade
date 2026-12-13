import { randomUUID } from 'node:crypto'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import { isSameStoreOfferPackaging } from '../../shared/pegolotti-store-offer-packaging'
import type Database from '../sqlite/sync-database'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { foldCatalogueText } from './supplier-catalogue'
import { closeDefaultReference, writeDefaultReference } from './restaurant-store-reference-history'

const sameText = (first: string | null | undefined, second: string | null | undefined) =>
  foldCatalogueText((first ?? '').trim().replace(/\s+/g, ' ')) ===
  foldCatalogueText((second ?? '').trim().replace(/\s+/g, ' '))

function isRenamedOffer(previous: PegolottiCatalogueProduct, current: PegolottiCatalogueProduct) {
  return (
    sameText(previous.name, current.name) &&
    sameText(previous.reference, current.reference) &&
    sameText(previous.brand, current.brand) &&
    isSameStoreOfferPackaging(current, previous)
  )
}

// A rewritten connector can renumber the same products; move links whose id vanished to the one successor.
export function migrateRenumberedCatalogueOffers(
  db: Database,
  supplierIds: readonly PegolottiLiveSupplierId[],
  at: string
): void {
  const stale = db
    .prepare(`SELECT link.* FROM restaurantProductOffers AS link
    JOIN supplierCatalogueImports AS catalogue ON catalogue.supplierId = link.supplierId
    WHERE link.endedAt IS NULL AND catalogue.status = 'complete' AND json_valid(link.offerWhenLinked)
      AND link.supplierId IN (SELECT value FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM supplierCatalogueProducts AS current
        WHERE current.supplierId = link.supplierId AND current.id = link.supplierProductId)
    ORDER BY link.linkedAt, link.id`)
    .all(JSON.stringify(supplierIds))
  const catalogue = db.prepare(`SELECT id, document FROM supplierCatalogueProducts
    WHERE supplierId = ? AND json_valid(document)
      AND lower(trim(coalesce(json_extract(document, '$.name'), ''))) = lower(trim(?))`)
  const sibling = db.prepare(`SELECT id, kind FROM restaurantProductOffers
    WHERE productId = ? AND supplierId = ? AND supplierProductId = ? AND endedAt IS NULL`)
  const claimed = db.prepare(`SELECT 1 FROM restaurantProductOffers WHERE supplierId = ?
    AND supplierProductId = ? AND endedAt IS NULL AND kind = 'exact' AND productId <> ?`)
  const isDefault = db.prepare(`SELECT 1 FROM restaurantProductDefaultReferences
    WHERE productId = ? AND offerLinkId = ? AND endedAt IS NULL`)
  const end = db.prepare('UPDATE restaurantProductOffers SET endedAt = ? WHERE id = ?')
  const repoint = db.prepare(`UPDATE restaurantProductOffers SET referenceLinkId = ?
    WHERE referenceLinkId = ? AND endedAt IS NULL`)
  const insert = db.prepare(`INSERT INTO restaurantProductOffers
    (id, productId, supplierId, supplierProductId, kind, relationship, quantityPerPack,
     linkedAt, offerWhenLinked, usageComment, referenceLinkId, provenance)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  for (const link of stale) {
    const previous = readPegolottiCatalogueProduct(link.offerWhenLinked)
    const successors = catalogue
      .all(link.supplierId, previous.name)
      .filter(({ document }) => isRenamedOffer(previous, readPegolottiCatalogueProduct(document)))
    if (successors.length !== 1) {
      continue
    }
    const [successor] = successors
    const productId = String(link.productId)
    const existing = sibling.get(productId, link.supplierId, successor!.id)
    let successorLinkId = typeof existing?.id === 'string' ? existing.id : null
    if (!successorLinkId) {
      if (link.kind === 'exact' && claimed.get(link.supplierId, successor!.id, productId)) {
        continue
      }
      successorLinkId = randomUUID()
    }
    const wasDefault = Boolean(isDefault.get(productId, link.id))
    end.run(at, link.id)
    if (!existing) {
      insert.run(
        successorLinkId,
        productId,
        link.supplierId,
        successor!.id,
        link.kind,
        link.relationship,
        link.quantityPerPack,
        at,
        String(successor!.document),
        link.usageComment,
        link.referenceLinkId,
        link.provenance
      )
    }
    repoint.run(successorLinkId, link.id)
    if (wasDefault && (existing?.kind ?? link.kind) === 'exact') {
      writeDefaultReference(db, productId, successorLinkId, at)
    } else if (wasDefault) {
      closeDefaultReference(db, productId, at)
    }
  }
}
