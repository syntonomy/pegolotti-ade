import { randomUUID } from 'node:crypto'
import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import {
  PEGOLOTTI_PROPOSAL_KINDS,
  storeOfferProvenance,
  type PegolottiStoreLinkKind,
  type PegolottiStoreOfferLink,
  type PegolottiStoreProduct,
  type PegolottiStoreProductDetails,
  type PegolottiStoreProductInput,
  type PegolottiStoreUnit
} from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import { compareReferencePacks } from './restaurant-store-reference-history'
import type { SqliteRow } from '../sqlite/sqlite-statement'
import { isSameStoreOfferPackaging } from '../../shared/pegolotti-store-offer-packaging'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { foldCatalogueText } from './supplier-catalogue'
import { isSupplierMerchandiseLine } from './supplier-purchase-line'
import {
  catalogueStorePackQuantity,
  statedStorePackQuantity
} from './restaurant-purchase-packaging'

export function readProductRow(row: SqliteRow): PegolottiStoreProduct {
  return {
    id: String(row.id),
    name: String(row.name),
    unit: row.unit as PegolottiStoreUnit,
    createdAt: String(row.createdAt)
  }
}

export function isVisibleStoreProduct(row: SqliteRow): boolean {
  if (row.mergedInto) {
    return false
  }
  const projected =
    typeof row.searchName === 'string' && row.searchName.endsWith(`\u001f${String(row.id)}`)
  return !projected || isSupplierMerchandiseLine(String(row.name))
}

export function canonicalRestaurantProductId(db: Database, productId: string): string {
  const row = db.prepare('SELECT mergedInto FROM restaurantProducts WHERE id = ?').get(productId)
  return typeof row?.mergedInto === 'string' ? row.mergedInto : productId
}

export function readStoreProducts(db: Database, query: string): PegolottiStoreProduct[] {
  const search = foldCatalogueText(query.trim())
  return db
    .prepare(`
    SELECT product.id, product.name, product.searchName, product.unit, product.createdAt,
      EXISTS (SELECT 1 FROM restaurantProductOffers AS offer
        WHERE offer.productId = product.id AND offer.endedAt IS NULL) AS hasSupplierReference
    FROM restaurantProducts AS product
    WHERE product.mergedInto IS NULL AND (
      instr(product.searchName, ?) > 0 OR EXISTS (
        SELECT 1 FROM restaurantProducts AS previous
        WHERE previous.mergedInto = product.id AND instr(previous.searchName, ?) > 0
      )
    ) ORDER BY product.searchName, product.unit
  `)
    .all(search, search)
    .filter(isVisibleStoreProduct)
    .map((row) => ({
      ...readProductRow(row),
      hasSupplierReference: row.hasSupplierReference === 1
    }))
}

/** Each article's main supplier reference, its exact one first, as the catalogue has it now. */
export function readStoreMainOffers(db: Database): Record<string, PegolottiCatalogueProduct> {
  const offers: Record<string, PegolottiCatalogueProduct> = {}
  const rows = db
    .prepare(`
    SELECT offer.productId, coalesce(catalogue.document, offer.offerWhenLinked) AS document
    FROM restaurantProductOffers AS offer
    LEFT JOIN supplierCatalogueProducts AS catalogue
      ON catalogue.supplierId = offer.supplierId AND catalogue.id = offer.supplierProductId
    WHERE offer.endedAt IS NULL
    ORDER BY offer.kind = 'exact' DESC, offer.linkedAt
  `)
    .all()
  for (const row of rows) {
    offers[String(row.productId)] ??= readPegolottiCatalogueProduct(row.document)
  }
  return offers
}

export function createStoreProduct(
  db: Database,
  input: PegolottiStoreProductInput
): PegolottiStoreProduct {
  const name = input.name.trim()
  const searchName = foldCatalogueText(name)
  const existing = db
    .prepare(`
    SELECT * FROM restaurantProducts WHERE mergedInto IS NULL AND unit = ?
      AND (searchName = ? OR searchName = ? || char(31) || id)
    ORDER BY searchName = ? DESC, createdAt, id LIMIT 2
  `)
    .all(input.unit, searchName, searchName, searchName)
  if (existing.length === 1 || existing[0]?.searchName === searchName) {
    return readProductRow(existing[0])
  }
  if (existing.length > 1) {
    throw new Error('Plusieurs articles portent ce nom. Précise le produit à ajouter.')
  }
  db.prepare(`
    INSERT INTO restaurantProducts(id, name, searchName, unit, createdAt) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (searchName, unit) DO NOTHING
  `).run(randomUUID(), name, searchName, input.unit, new Date().toISOString())
  const row = db
    .prepare('SELECT * FROM restaurantProducts WHERE searchName = ? AND unit = ?')
    .get(searchName, input.unit)
  if (!row) {
    throw new Error('L’article n’a pas pu être enregistré.')
  }
  return row.mergedInto ? readProduct(db, String(row.mergedInto))!.product : readProductRow(row)
}

export function renameStoreProduct(
  db: Database,
  requestedId: string,
  nextName: string,
  options: { preserveHomonyms?: boolean } = {}
): PegolottiStoreProduct {
  const name = nextName.trim()
  if (!name || name.length > 150 || /\p{Cc}/u.test(name)) {
    throw new Error('Indique un nom d’article de 1 à 150 caractères.')
  }
  const ownTransaction = !db.isTransaction
  if (ownTransaction) {
    db.exec('BEGIN IMMEDIATE')
  }
  try {
    const productId = canonicalRestaurantProductId(db, requestedId)
    const row = db.prepare('SELECT * FROM restaurantProducts WHERE id = ?').get(productId)
    if (!row || !isVisibleStoreProduct(row)) {
      throw new Error('Article du magasin introuvable.')
    }
    const searchName = foldCatalogueText(name)
    const suffix = `\u001f${productId}`
    const projected = typeof row.searchName === 'string' && row.searchName.endsWith(suffix)
    if (
      !options.preserveHomonyms &&
      name !== row.name &&
      db
        .prepare(`
        SELECT 1 FROM restaurantProducts
        WHERE id <> ? AND mergedInto IS NULL AND unit = ? AND (
          searchName = ? OR searchName = ? || char(31) || id
        ) LIMIT 1
      `)
        .get(productId, row.unit, searchName, searchName)
    ) {
      throw new Error('Un autre article du magasin porte déjà ce nom avec la même unité.')
    }
    const archivedName = db
      .prepare(`
      SELECT 1 FROM restaurantProducts WHERE searchName = ? AND unit = ? AND mergedInto IS NOT NULL
    `)
      .get(searchName, row.unit)
    db.prepare(`
      UPDATE restaurantProducts SET name = ?, searchName = ?, nameOrigin = 'manual' WHERE id = ?
    `).run(
      name,
      projected || archivedName || options.preserveHomonyms ? searchName + suffix : searchName,
      productId
    )
    if (ownTransaction) {
      db.exec('COMMIT')
    }
    return readProductRow({ ...row, name })
  } catch (error) {
    if (ownTransaction) {
      db.exec('ROLLBACK')
    }
    throw error
  }
}

export function readStoreOfferLink(
  row: SqliteRow,
  unit?: PegolottiStoreUnit
): PegolottiStoreOfferLink {
  const offer =
    typeof row.document === 'string' ? readPegolottiCatalogueProduct(row.document) : null
  const offerWhenLinked = readPegolottiCatalogueProduct(row.offerWhenLinked)
  const currentQuantity = offer && unit ? catalogueStorePackQuantity(offer, unit) : null
  const conflictingPurchaseQuantity =
    row.provenance === 'purchase' &&
    !offer?.unit?.trim() &&
    offer?.priceBasis == null &&
    typeof row.quantityPerPack === 'number' &&
    currentQuantity !== null &&
    Math.abs(row.quantityPerPack - currentQuantity) > 0.000001
  const supplierChanged =
    row.endedAt === null &&
    offer !== null &&
    (!isSameStoreOfferPackaging(offer, offerWhenLinked) || conflictingPurchaseQuantity)
  // The pack size is the supplier's: what its catalogue states now stands without being confirmed.
  const stated =
    offer && unit && !conflictingPurchaseQuantity ? statedStorePackQuantity(offer, unit) : null
  const packagingChanged = supplierChanged && stated === null
  const relationship = PEGOLOTTI_PROPOSAL_KINDS.find((kind) => kind === row.relationship)
  return {
    id: String(row.id),
    supplierId: row.supplierId as PegolottiLiveSupplierId,
    supplierProductId: String(row.supplierProductId),
    kind: row.kind as PegolottiStoreLinkKind,
    ...(relationship && { relationship }),
    ...(typeof row.usageComment === 'string' && { usageComment: row.usageComment }),
    quantityPerPack:
      !supplierChanged && typeof row.quantityPerPack === 'number' ? row.quantityPerPack : stated,
    linkedAt: String(row.linkedAt),
    endedAt: typeof row.endedAt === 'string' ? row.endedAt : null,
    provenance: storeOfferProvenance(row.provenance),
    packagingChanged,
    offer,
    offerWhenLinked
  }
}

export function readProduct(
  db: Database,
  requestedId: string
): PegolottiStoreProductDetails | null {
  const productId = canonicalRestaurantProductId(db, requestedId)
  const row = db.prepare('SELECT * FROM restaurantProducts WHERE id = ?').get(productId)
  if (!row || !isVisibleStoreProduct(row)) {
    return null
  }
  const product = readProductRow(row)
  const links = db
    .prepare(`
    SELECT link.*, current.document FROM restaurantProductOffers AS link
    LEFT JOIN supplierCatalogueProducts AS current ON current.supplierId = link.supplierId
      AND current.id = link.supplierProductId
    WHERE link.productId = ?
    ORDER BY link.linkedAt DESC, link.id
  `)
    .all(productId)
  const selected = db
    .prepare(`
    SELECT offerLinkId, offerDocument FROM restaurantProductDefaultReferences
    WHERE productId = ? AND endedAt IS NULL
  `)
    .get(productId)
  const defaultOfferLinkId =
    typeof selected?.offerLinkId === 'string' ? selected.offerLinkId : undefined
  const reference = selected && readPegolottiCatalogueProduct(selected.offerDocument)
  const offers = links.map((link) => {
    const offer = readStoreOfferLink(link, product.unit)
    const relationshipToDefault =
      offer.kind === 'alternative'
        ? 'alternative'
        : defaultOfferLinkId && defaultOfferLinkId === link.referenceLinkId
          ? offer.relationship
          : reference && compareReferencePacks(offer.offerWhenLinked, reference)
    return { ...offer, ...(relationshipToDefault && { relationshipToDefault }) }
  })
  return {
    product,
    ...(defaultOfferLinkId && { defaultOfferLinkId }),
    offers: offers.filter((link) => link.endedAt === null),
    history: offers.filter((link) => link.endedAt !== null),
    purchasedFrom: db
      .prepare(`
      SELECT DISTINCT supplierId FROM restaurantPurchaseProductKeys
      WHERE productId = ? AND supplierId IS NOT NULL ORDER BY supplierId
    `)
      .all(productId)
      .map(({ supplierId }) => supplierId)
      .filter(isPegolottiLiveSupplierId)
  }
}
