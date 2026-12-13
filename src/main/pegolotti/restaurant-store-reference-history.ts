import {
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId,
  type PegolottiOrderLine
} from '../../shared/pegolotti'
import type { PegolottiPurchaseEvidenceLine } from '../../shared/pegolotti-purchase-statistics'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type Database from '../sqlite/sync-database'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { foldCatalogueText } from './supplier-catalogue'
import { readCataloguePack } from './supplier-catalogue-identity'
import { catalogueProductGtins } from './supplier-catalogue-gtins'
import type { PegolottiStoreOfferLink } from '../../shared/pegolotti-restaurant-store'

export function initializeRestaurantReferenceHistory(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS restaurantProductDefaultReferences (
      id INTEGER PRIMARY KEY,
      productId TEXT NOT NULL REFERENCES restaurantProducts(id),
      offerLinkId TEXT NOT NULL REFERENCES restaurantProductOffers(id),
      offerDocument TEXT NOT NULL,
      startedAt TEXT NOT NULL,
      endedAt TEXT CHECK (endedAt IS NULL OR endedAt >= startedAt)
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS restaurantProductCurrentDefault
      ON restaurantProductDefaultReferences(productId) WHERE endedAt IS NULL;
    CREATE INDEX IF NOT EXISTS restaurantProductDefaultHistory
      ON restaurantProductDefaultReferences(productId, startedAt);
  `)
}

export function closeDefaultReference(db: Database, productId: string, at: string): void {
  db.prepare(`
    UPDATE restaurantProductDefaultReferences SET endedAt = ?
    WHERE productId = ? AND endedAt IS NULL
  `).run(at, productId)
}

export function writeDefaultReference(
  db: Database,
  productId: string,
  linkId: string,
  at: string
): void {
  const link = db
    .prepare(`
    SELECT COALESCE(current.document, link.offerWhenLinked) AS document
    FROM restaurantProductOffers AS link
    LEFT JOIN supplierCatalogueProducts AS current ON current.supplierId = link.supplierId
      AND current.id = link.supplierProductId
    WHERE link.productId = ? AND link.id = ? AND link.kind = 'exact' AND link.endedAt IS NULL
  `)
    .get(productId, linkId)
  if (typeof link?.document !== 'string') {
    throw new Error('Choisis une référence approuvée pour cet article.')
  }
  closeDefaultReference(db, productId, at)
  db.prepare(`
    INSERT INTO restaurantProductDefaultReferences(productId, offerLinkId, offerDocument, startedAt)
    VALUES (?, ?, ?, ?)
  `).run(productId, linkId, link.document, at)
}

export function selectSingleDefaultReferences(db: Database, at: string, productId?: string): void {
  db.prepare(`
    INSERT INTO restaurantProductDefaultReferences(productId, offerLinkId, offerDocument, startedAt)
    SELECT link.productId, link.id, link.offerWhenLinked, ?
    FROM restaurantProductOffers AS link
    JOIN restaurantProducts AS product ON product.id = link.productId
    WHERE link.kind = 'exact' AND link.endedAt IS NULL AND product.mergedInto IS NULL
      AND (? IS NULL OR link.productId = ?)
      AND NOT EXISTS (SELECT 1 FROM restaurantProductDefaultReferences AS history
        WHERE history.productId = link.productId AND history.endedAt IS NULL)
      AND NOT EXISTS (SELECT 1 FROM restaurantProductOffers AS other
        WHERE other.productId = link.productId AND other.id <> link.id
          AND other.kind = 'exact' AND other.endedAt IS NULL)
  `).run(at, productId ?? null, productId ?? null)
}

export function followReplacementDefaultReference(
  db: Database,
  productId: string,
  previous: PegolottiStoreOfferLink,
  offer: PegolottiCatalogueProduct
): void {
  if (
    previous.offer ||
    previous.supplierId !== offer.supplierId ||
    previous.supplierProductId === offer.id
  ) {
    return
  }
  const reference = referenceKey(previous.offerWhenLinked.reference)
  const codes = catalogueProductGtins(previous.offerWhenLinked)
  if (
    !(reference && reference === referenceKey(offer.reference)) &&
    !catalogueProductGtins(offer).some((code) => codes.includes(code))
  ) {
    return
  }
  const replacement = db
    .prepare(`
    SELECT link.id FROM restaurantProductDefaultReferences selected
    JOIN restaurantProductOffers link ON link.productId = selected.productId
    WHERE selected.productId = ? AND selected.offerLinkId = ? AND selected.endedAt IS NULL
      AND link.supplierId = ? AND link.supplierProductId = ? AND link.kind = 'exact' AND link.endedAt IS NULL
  `)
    .get(productId, previous.id, offer.supplierId, offer.id)
  if (replacement && typeof replacement.id === 'string') {
    writeDefaultReference(db, productId, replacement.id, new Date().toISOString())
  }
}

export function compareReferencePacks(
  offer: PegolottiCatalogueProduct,
  usual: PegolottiCatalogueProduct
) {
  const brand = foldCatalogueText(offer.brand ?? '').trim()
  const usualBrand = foldCatalogueText(usual.brand ?? '').trim()
  const soldPack = readCataloguePack(offer)
  const usualPack = readCataloguePack(usual)
  if (
    (brand && usualBrand && brand !== usualBrand) ||
    soldPack.conflictingCount ||
    usualPack.conflictingCount ||
    (soldPack.form && usualPack.form && soldPack.form !== usualPack.form)
  ) {
    return undefined
  }
  const { measurement, units } = soldPack
  const { measurement: usualMeasurement, units: usualUnits } = usualPack
  if (measurement && usualMeasurement && measurement.unit === usualMeasurement.unit) {
    const sameUnit = Math.abs(measurement.amount - usualMeasurement.amount) < 0.000001
    return sameUnit && (units ?? 1) === (usualUnits ?? 1) ? 'identique' : 'autre_conditionnement'
  }
  if (!measurement && !usualMeasurement && units && usualUnits && Math.max(units, usualUnits) > 1) {
    return units === usualUnits ? 'identique' : 'autre_conditionnement'
  }
  return undefined
}

function referenceKey(value: string | null | undefined): string | undefined {
  return value?.trim().toUpperCase() || undefined
}

type ReferenceEvidence = Pick<
  PegolottiPurchaseEvidenceLine,
  'defaultReference' | 'referenceRelation'
>

export function readOrderReferenceEvidence(db: Database, productId: string) {
  const defaults = db
    .prepare(`
    SELECT selection.offerLinkId, selection.offerDocument, link.supplierId, link.supplierProductId,
      date(selection.startedAt, 'localtime') AS fromDay,
      date(selection.endedAt, 'localtime') AS untilDay
    FROM restaurantProductDefaultReferences AS selection
    JOIN restaurantProductOffers AS link ON link.id = selection.offerLinkId
    WHERE selection.productId = ?
  `)
    .all(productId)
  const links = db
    .prepare(`
    SELECT id, supplierId, supplierProductId, kind, relationship, referenceLinkId, offerWhenLinked,
      date(linkedAt, 'localtime') AS fromDay, date(endedAt, 'localtime') AS untilDay
    FROM restaurantProductOffers WHERE productId = ?
  `)
    .all(productId)
    .map((row) => ({
      id: row.id,
      supplierId: row.supplierId,
      supplierProductId: row.supplierProductId,
      kind: row.kind,
      relationship: row.relationship,
      referenceLinkId: row.referenceLinkId,
      fromDay: row.fromDay,
      untilDay: row.untilDay,
      offer: readPegolottiCatalogueProduct(row.offerWhenLinked)
    }))
  return (
    day: string | null,
    supplierId: PegolottiLiveSupplierId,
    line: PegolottiOrderLine,
    orderOfferId: string | null
  ): ReferenceEvidence => {
    if (!day) {
      return {}
    }
    const selected = defaults.find(
      (row) =>
        typeof row.fromDay === 'string' &&
        row.fromDay < day &&
        (row.untilDay === null || String(row.untilDay) > day)
    )
    const recordedDefault = selected && readPegolottiCatalogueProduct(selected.offerDocument)
    const defaultReference =
      recordedDefault && selected && isPegolottiLiveSupplierId(selected.supplierId)
        ? {
            supplierId: selected.supplierId,
            name: recordedDefault.name,
            reference: recordedDefault.reference ?? undefined
          }
        : undefined
    const catalogueId =
      line.catalogueMatch?.status === 'matched' ? line.catalogueMatch.productId : undefined
    const ref = referenceKey(line.reference)
    const matches = links.filter(
      (link) =>
        link.supplierId === supplierId &&
        (link.id === orderOfferId ||
          (catalogueId
            ? link.supplierProductId === catalogueId
            : ref && referenceKey(link.offer.reference) === ref)) &&
        typeof link.fromDay === 'string' &&
        link.fromDay < day &&
        (link.untilDay === null || String(link.untilDay) > day)
    )
    const purchased = matches.length === 1 ? matches[0] : undefined
    let referenceRelation: ReferenceEvidence['referenceRelation']
    if (purchased?.kind === 'alternative') {
      referenceRelation = 'alternative'
    } else if (purchased && selected && recordedDefault) {
      if (
        purchased.supplierId === selected.supplierId &&
        purchased.supplierProductId === selected.supplierProductId
      ) {
        referenceRelation = 'default'
      } else if (
        purchased.referenceLinkId === selected.offerLinkId &&
        (purchased.relationship === 'identique' ||
          purchased.relationship === 'autre_conditionnement')
      ) {
        referenceRelation = purchased.relationship
      } else {
        referenceRelation = compareReferencePacks(purchased.offer, recordedDefault)
      }
    }
    return {
      ...(defaultReference && { defaultReference }),
      ...(referenceRelation && { referenceRelation })
    }
  }
}
