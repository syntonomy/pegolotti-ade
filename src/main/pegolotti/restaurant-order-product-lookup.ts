import type { PegolottiLiveSupplierId, PegolottiOrderLine } from '../../shared/pegolotti'
import {
  storeOfferProvenance,
  type PegolottiStoreOfferProvenance,
  type PegolottiStoreProduct,
  type PegolottiStoreUnit
} from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import type { SqliteRow } from '../sqlite/sqlite-statement'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { purchaseProductKey } from './restaurant-purchase-identity'
import { purchasePackSize } from './restaurant-purchase-packaging'
import { packagingEvidence } from './supplier-document-prices'
import { readOrderCatalogueMatches } from './supplier-order-catalogue'

export type ApprovedOrderLineProduct = {
  offerLinkId: string | null
  product: PegolottiStoreProduct
  reference: string | null
  pack: string | null
  detailedOffer?: ReturnType<typeof readPegolottiCatalogueProduct>
  quantityPerPack: number | null
  provenance: PegolottiStoreOfferProvenance
  linkedDay?: string
}

function readApprovedOffer(row: SqliteRow): ApprovedOrderLineProduct {
  return {
    offerLinkId: String(row.offerLinkId),
    product: {
      id: String(row.id),
      name: String(row.name),
      unit: row.unit as PegolottiStoreUnit,
      createdAt: String(row.createdAt)
    },
    reference: typeof row.reference === 'string' ? row.reference.trim().toUpperCase() : null,
    pack: typeof row.packaging === 'string' ? packagingEvidence(row.packaging) : null,
    detailedOffer:
      (row.supplierId === 'metro' || row.supplierId === 'halal-food-service') && row.offerDocument
        ? readPegolottiCatalogueProduct(row.offerDocument)
        : undefined,
    quantityPerPack: typeof row.quantityPerPack === 'number' ? row.quantityPerPack : null,
    provenance: storeOfferProvenance(row.provenance),
    linkedDay: typeof row.linkedDay === 'string' ? row.linkedDay : undefined
  }
}

const approvedOfferSelection = `
  SELECT link.id AS offerLinkId, link.supplierId, link.supplierProductId, link.quantityPerPack,
    link.provenance, date(link.linkedAt, 'localtime') AS linkedDay,
    product.id, product.name, product.unit, product.createdAt,
    CASE WHEN json_valid(offerWhenLinked) THEN offerWhenLinked END AS offerDocument,
    CASE WHEN json_valid(offerWhenLinked) THEN json_extract(offerWhenLinked, '$.reference') END AS reference,
    CASE WHEN json_valid(offerWhenLinked) THEN json_extract(offerWhenLinked, '$.packaging') END AS packaging
  FROM restaurantProductOffers AS link JOIN restaurantProducts AS product ON product.id = link.productId
`

export function readOrderAlternativeLookup(db: Database) {
  const alternatives = db.prepare(`
    ${approvedOfferSelection}
    WHERE link.kind = 'alternative' AND product.mergedInto IS NULL
      AND link.supplierId = ? AND link.supplierProductId = ?
      AND date(link.linkedAt, 'localtime') < ?
      AND (link.endedAt IS NULL OR date(link.endedAt, 'localtime') > ?)
    LIMIT 2
  `)
  return (supplierId: PegolottiLiveSupplierId, catalogueId: string, day: string | null) => {
    if (!day) {
      return null
    }
    const rows = alternatives.all(supplierId, catalogueId, day, day)
    return rows.length === 1 ? readApprovedOffer(rows[0]!) : null
  }
}

export function readOrderLineProductLookup(db: Database) {
  const rows = db
    .prepare(`
    ${approvedOfferSelection}
    WHERE link.kind = 'exact' AND link.endedAt IS NULL
  `)
    .all()
  const byId = new Map<string, ApprovedOrderLineProduct>()
  const byReference = new Map<string, ApprovedOrderLineProduct | null>()
  for (const row of rows) {
    const link = readApprovedOffer(row)
    const { reference } = link
    byId.set(JSON.stringify([row.supplierId, row.supplierProductId]), link)
    if (reference) {
      const key = JSON.stringify([row.supplierId, reference])
      byReference.set(key, byReference.has(key) ? null : link)
    }
  }
  const current = readOrderCatalogueMatches(db)
  const alternative = readOrderAlternativeLookup(db)
  const byPurchase = db.prepare(`
    SELECT product.id, product.name, product.unit, product.createdAt
    FROM restaurantPurchaseProductKeys AS source
    JOIN restaurantProducts AS product ON product.id = source.productId WHERE source.identity = ?
  `)
  return (
    supplierId: PegolottiLiveSupplierId,
    line: PegolottiOrderLine,
    day: string | null
  ): ApprovedOrderLineProduct | null => {
    const reference = line.reference?.trim().toUpperCase() ?? null
    const metroGtin = supplierId === 'metro' && Boolean(line.gtin)
    const match = line.catalogueMatch ?? current(supplierId, line)
    const source = byPurchase.get(purchaseProductKey(supplierId, line))
    const supports = (link: ApprovedOrderLineProduct) =>
      (link.provenance !== 'catalogue' || Boolean(day && link.linkedDay && link.linkedDay < day)) &&
      (link.provenance === 'manual' || !source || source.id === link.product.id)
    if ((reference || metroGtin) && match.status === 'matched') {
      const link = byId.get(JSON.stringify([supplierId, match.productId]))
      if (link && (link.reference === reference || metroGtin) && supports(link)) {
        return link
      }
    }
    if (match.status === 'unmatched' && reference && !metroGtin) {
      const link = byReference.get(JSON.stringify([supplierId, reference]))
      if (link && supports(link)) {
        return link
      }
    }
    if ((reference || metroGtin) && match.status === 'matched') {
      const eligible = alternative(supplierId, match.productId, day)
      if (eligible && (!source || source.id === eligible.product.id)) {
        return eligible
      }
    }
    if (!source) {
      return null
    }
    const pack = packagingEvidence(line.name)
    const { unit, amount } = purchasePackSize(pack)
    return {
      offerLinkId: null,
      product: {
        id: String(source.id),
        name: String(source.name),
        unit: source.unit as PegolottiStoreUnit,
        createdAt: String(source.createdAt)
      },
      reference,
      pack,
      quantityPerPack: unit === source.unit && !/#\d+F\d+$/i.test(reference ?? '') ? amount : null,
      provenance: 'purchase'
    }
  }
}
