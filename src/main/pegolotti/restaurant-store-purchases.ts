import { randomUUID } from 'node:crypto'
import type { PegolottiLiveSupplierId, PegolottiOrderLine } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiStoreUnit } from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { purchaseProductKey } from './restaurant-purchase-identity'
import { projectRestaurantOrderLineLinks } from './restaurant-order-line-links'
import { readOrderAlternativeLookup } from './restaurant-order-product-lookup'
import { restaurantPurchaseProductName } from './restaurant-product-name'
import {
  packIdentity,
  purchasePackSize,
  restaurantPurchasePacks
} from './restaurant-purchase-packaging'
import { consolidateRestaurantStoreProducts } from './restaurant-store-consolidation'
import { linkVerifiedCatalogueReferences } from './restaurant-store-identity-links'
import { migrateRenumberedCatalogueOffers } from './restaurant-store-offer-id-migration'
import { foldCatalogueText } from './supplier-catalogue'
import { catalogueProductGtins, normalizeSupplierGtin } from './supplier-catalogue-gtins'
import { packagingEvidence } from './supplier-document-prices'
import { readOrderCatalogueMatches } from './supplier-order-catalogue'
import { supplierOrderLineSchema } from './supplier-orders'
import { readSupplierPurchases } from './supplier-purchase-documents'
import { isSupplierMerchandiseLine } from './supplier-purchase-line'
import { selectSingleDefaultReferences } from './restaurant-store-reference-history'
import { createRestaurantCommercialProductLookup } from './restaurant-product-commercial-identity'
import {
  createRestaurantPurchaseProductIdentityLookup,
  readRestaurantPurchaseProductCandidates
} from './restaurant-purchase-product-candidates'
import { canonicalRestaurantProductId } from './restaurant-store-records'
import { mergeRestaurantStoreProductGroup } from './restaurant-store-consolidation-write'

export function initializeRestaurantPurchaseProducts(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS restaurantPurchaseProductKeys (
      identity TEXT PRIMARY KEY, productId TEXT NOT NULL REFERENCES restaurantProducts(id),
      supplierId TEXT REFERENCES suppliers(id)
    );
    CREATE INDEX IF NOT EXISTS restaurantPurchaseProductsByProduct
      ON restaurantPurchaseProductKeys(productId, supplierId) WHERE supplierId IS NOT NULL;
  `)
  if (
    !db
      .prepare('PRAGMA table_info(restaurantProductOffers)')
      .all()
      .some(({ name }) => name === 'provenance')
  ) {
    db.exec(
      "ALTER TABLE restaurantProductOffers ADD COLUMN provenance TEXT NOT NULL DEFAULT 'manual'"
    )
  }
}

function purchaseIdentityKeys(
  supplierId: PegolottiLiveSupplierId,
  line: PegolottiOrderLine,
  offer: PegolottiCatalogueProduct | null,
  pack: string | null
): string[] {
  const catalogueKey = offer ? [JSON.stringify([supplierId, 'catalogue', offer.id])] : []
  const offerCodes = offer ? catalogueProductGtins(offer) : []
  const gtin =
    (line.gtin && normalizeSupplierGtin(line.gtin)) ||
    (offerCodes.length === 1 ? offerCodes[0] : undefined)
  const shared = gtin && pack ? [JSON.stringify(['gtin', gtin, packIdentity(pack)])] : []
  return [...catalogueKey, purchaseProductKey(supplierId, line), ...shared]
}

function projectPurchaseProducts(
  db: Database,
  purchases: ReturnType<typeof readSupplierPurchases>['purchases']
): void {
  const findCatalogueMatch = readOrderCatalogueMatches(db)
  const findAlternative = readOrderAlternativeLookup(db)
  const findCommercialTargets = createRestaurantCommercialProductLookup(db)
  const readOffer = db.prepare(
    'SELECT document FROM supplierCatalogueProducts WHERE supplierId = ? AND id = ?'
  )
  const findIdentity = createRestaurantPurchaseProductIdentityLookup(db)
  const remember = db.prepare(
    'INSERT OR IGNORE INTO restaurantPurchaseProductKeys VALUES (?, ?, ?)'
  )
  const findLink = db.prepare(`
    SELECT id, productId, provenance, endedAt, date(linkedAt, 'localtime') AS linkedDay
    FROM restaurantProductOffers WHERE supplierId = ? AND supplierProductId = ?
    AND kind = 'exact' ORDER BY endedAt IS NULL DESC, linkedAt DESC LIMIT 1
  `)
  const addProduct = db.prepare(
    `INSERT INTO restaurantProducts(id, name, searchName, unit, createdAt, nameOrigin)
     VALUES (?, ?, ?, ?, ?, 'purchase')`
  )
  const readProduct = db.prepare(
    'SELECT name, nameOrigin, unit FROM restaurantProducts WHERE id = ?'
  )
  const readOriginalOffer = db.prepare(`
    SELECT offerWhenLinked FROM restaurantProductOffers
    WHERE productId = ? AND provenance = 'purchase'
      AND CASE WHEN json_valid(offerWhenLinked) THEN json_extract(offerWhenLinked, '$.name') END = ?
    ORDER BY linkedAt LIMIT 1
  `)
  const updatePurchaseTitle = db.prepare(`
    UPDATE restaurantProducts SET name = ?, searchName = ? WHERE id = ? AND nameOrigin = 'purchase'
  `)
  const addLink = db.prepare(`
    INSERT OR IGNORE INTO restaurantProductOffers
      (id, productId, supplierId, supplierProductId, kind, relationship, quantityPerPack, linkedAt, offerWhenLinked, provenance)
    VALUES (?, ?, ?, ?, 'exact', ?, ?, ?, ?, 'purchase')
  `)
  const fillMissingPurchaseQuantity = db.prepare(`
    UPDATE restaurantProductOffers SET quantityPerPack = ?, offerWhenLinked = ?
    WHERE id = ? AND endedAt IS NULL AND provenance = 'purchase' AND quantityPerPack IS NULL
  `)
  const correctUnlinkedContainerUnit = db.prepare(`
    UPDATE restaurantProducts SET unit = 'piece'
    WHERE id = ? AND unit = 'l' AND instr(searchName, char(31)) > 0
    AND NOT EXISTS (SELECT 1 FROM restaurantProductOffers WHERE productId = restaurantProducts.id)
    AND NOT EXISTS (SELECT 1 FROM restaurantStockEvents WHERE productId = restaurantProducts.id)
    AND NOT EXISTS (
      SELECT 1 FROM restaurantBasketDraft, json_each(restaurantBasketDraft.document, '$.needs') AS need
      WHERE json_extract(need.value, '$.productId') = restaurantProducts.id
    )
  `)
  const projected = new Set<string>()
  const now = new Date().toISOString()
  for (const {
    order: { supplierId, lines, date }
  } of purchases) {
    for (const raw of lines) {
      const result = supplierOrderLineSchema.safeParse(raw)
      if (
        !result.success ||
        !isSupplierMerchandiseLine(result.data.name) ||
        result.data.quantity === 0
      ) {
        continue
      }
      const line = result.data
      const identity = purchaseProductKey(supplierId, line)
      if (projected.has(identity)) {
        continue
      }
      projected.add(identity)
      const match = findCatalogueMatch(supplierId, line)
      const document =
        match.status === 'matched' ? readOffer.get(supplierId, match.productId)?.document : null
      const offer = document ? readPegolottiCatalogueProduct(document) : null
      const { document: documentPack, catalogue: cataloguePack } = restaurantPurchasePacks(
        line,
        offer
      )
      const visibleOffer =
        documentPack && cataloguePack && packIdentity(documentPack) !== packIdentity(cataloguePack)
          ? null
          : offer
      const pack = documentPack ?? (visibleOffer ? cataloguePack : null)
      const { unit, amount } = purchasePackSize(pack)
      const keys = purchaseIdentityKeys(supplierId, line, visibleOffer, pack)
      const link = visibleOffer && findLink.get(supplierId, visibleOffer.id)
      const linked =
        link &&
        (link.provenance !== 'catalogue' ||
          (date && typeof link.linkedDay === 'string' && link.linkedDay < date))
          ? link
          : null
      let productId = findIdentity(
        keys,
        visibleOffer ?? {
          supplierId,
          id: identity,
          name: line.name,
          reference: line.reference,
          observedAt: date ?? ''
        },
        unit
      )
      productId = typeof linked?.productId === 'string' ? linked.productId : productId
      if (visibleOffer && !linked) {
        const alternative = findAlternative(supplierId, visibleOffer.id, date)
        if (alternative && (!productId || productId === alternative.product.id)) {
          continue
        }
      }
      let relationship: 'identique' | 'autre_conditionnement' = 'identique'
      if (typeof productId !== 'string' && visibleOffer) {
        const [target, ...others] = findCommercialTargets(visibleOffer, unit)
        if (
          target &&
          (!others.length ||
            mergeRestaurantStoreProductGroup(
              db,
              target.productId,
              others.map(({ productId }) => productId),
              true,
              { origin: 'purchase-identity' }
            ))
        ) {
          productId = target.productId
          relationship = target.relationship
        }
      }
      if (
        typeof productId !== 'string' &&
        readRestaurantPurchaseProductCandidates(db, {
          line,
          offer: visibleOffer,
          unit: pack ? unit : null
        }).length
      ) {
        continue
      }
      if (typeof productId !== 'string') {
        productId = randomUUID()
        const name = restaurantPurchaseProductName(
          visibleOffer?.name ?? line.name,
          unit,
          pack,
          visibleOffer
        )
        addProduct.run(productId, name, `${foldCatalogueText(name)}\u001f${productId}`, unit, now)
      } else {
        productId = canonicalRestaurantProductId(db, productId)
      }
      if (
        visibleOffer &&
        unit === 'piece' &&
        documentPack &&
        cataloguePack &&
        purchasePackSize(packagingEvidence(line.name)).unit === 'l'
      ) {
        correctUnlinkedContainerUnit.run(productId)
      }
      const product = readProduct.get(productId)
      if (product?.nameOrigin === 'purchase' && typeof product.name === 'string') {
        const matchesSource =
          product.name === line.name.trim() || product.name === visibleOffer?.name
        const snapshot = matchesSource ? undefined : readOriginalOffer.get(productId, product.name)
        if (matchesSource || snapshot) {
          const titleSource =
            visibleOffer ??
            (snapshot ? readPegolottiCatalogueProduct(snapshot.offerWhenLinked) : null)
          const name = restaurantPurchaseProductName(
            titleSource?.name ?? product.name,
            product.unit as PegolottiStoreUnit,
            pack,
            titleSource
          )
          if (name !== product.name) {
            updatePurchaseTitle.run(name, `${foldCatalogueText(name)}\u001f${productId}`, productId)
          }
        }
      }
      for (const key of keys) {
        remember.run(key, productId, key === identity ? supplierId : null)
      }
      if (visibleOffer) {
        const promotionQuantity = /#\d+F\d+$/i.test(line.reference ?? '')
        const quantity =
          cataloguePack && !promotionQuantity && product?.unit === unit ? amount : null
        if (!linked && !link?.endedAt) {
          addLink.run(
            randomUUID(),
            productId,
            supplierId,
            visibleOffer.id,
            relationship,
            quantity,
            now,
            String(document)
          )
        } else if (linked && quantity !== null) {
          fillMissingPurchaseQuantity.run(quantity, String(document), linked.id)
        }
      }
    }
  }
}

export function reconcileRestaurantPurchaseProducts(
  db: Database,
  supplierIds: readonly PegolottiLiveSupplierId[]
): void {
  db.exec('BEGIN IMMEDIATE')
  try {
    const { purchases } = readSupplierPurchases(db)
    consolidateRestaurantStoreProducts(db)
    projectPurchaseProducts(db, purchases)
    consolidateRestaurantStoreProducts(db)
    const linkedAt = new Date().toISOString()
    migrateRenumberedCatalogueOffers(db, supplierIds, linkedAt)
    selectSingleDefaultReferences(db, linkedAt)
    projectRestaurantOrderLineLinks(db, purchases)
    linkVerifiedCatalogueReferences(db, supplierIds, linkedAt)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
