import {
  comparablePegolottiPrices,
  type PegolottiDocumentPriceMovement,
  type PegolottiDocumentPriceQuery,
  type PegolottiHistoricalPriceMovement,
  type PegolottiPriceObservation,
  type PegolottiPricePeriod,
  type PegolottiPriceSeriesPoint,
  type PegolottiPriceSeriesQuery,
  type PegolottiPriceSource,
  type PegolottiSupplierId
} from '../../shared/pegolotti'
import type {
  PegolottiCataloguePriceLink,
  PegolottiCatalogueProduct
} from '../../shared/pegolotti-catalogue'
import type Database from '../sqlite/sync-database'
import { readPrice } from './supplier-snapshot'
import {
  readSupplierDocumentPriceMovement,
  readSupplierDocumentPriceMovements,
  readSupplierDocumentPriceSeries
} from './supplier-document-prices'
import { metroPriceObservations } from './metro-price-observations'
import {
  readSupplierTimelineMovement,
  readSupplierTimelineMovements,
  readSupplierTimelineSeries
} from './supplier-price-timeline'

export class SupplierPriceHistory {
  constructor(
    private readonly withDatabase: <T>(operation: (db: Database) => T) => T,
    private readonly ids: readonly PegolottiSupplierId[]
  ) {}

  history(supplierId: PegolottiSupplierId, reference: string): PegolottiPriceObservation[] {
    return this.withDatabase((db) => readSupplierPriceHistory(db, this.ids, supplierId, reference))
  }

  series(query: PegolottiPriceSeriesQuery): PegolottiPriceSeriesPoint[] {
    return this.ids.includes(query.supplierId)
      ? this.withDatabase((db) => readSupplierTimelineSeries(db, query, new Date()))
      : []
  }

  timelineMovement(query: PegolottiPriceSeriesQuery) {
    return this.ids.includes(query.supplierId)
      ? this.withDatabase((db) => readSupplierTimelineMovement(db, query, new Date()))
      : null
  }

  documentMovement(query: PegolottiDocumentPriceQuery): PegolottiDocumentPriceMovement | null {
    return this.ids.includes(query.supplierId)
      ? this.withDatabase((db) => readSupplierDocumentPriceMovement(db, query))
      : null
  }

  movements(
    days: PegolottiPricePeriod,
    source: PegolottiPriceSource
  ): PegolottiHistoricalPriceMovement[] {
    return this.withDatabase((db) => readSupplierPriceMovements(db, this.ids, days, source))
  }

  catalogueLinks(
    profileId: string,
    product: PegolottiCatalogueProduct
  ): PegolottiCataloguePriceLink[] {
    return this.ids.includes(product.supplierId)
      ? this.withDatabase((db) => readCataloguePriceLinks(db, profileId, product))
      : []
  }
}

function cataloguePortalReference(db: Database, product: PegolottiCatalogueProduct): string | null {
  const { supplierId, id, variant, packaging, taxBasis, reference, sourceUrl } = product
  if (supplierId === 'metro') {
    const hall = product.attributes?.find(({ name }) => name === 'Halle METRO')?.value
    return hall ? (metroPriceObservations([product], hall)[0]?.reference ?? null) : null
  }
  if (
    product.fulfillment != null ||
    product.prices?.length ||
    product.format != null ||
    (product.priceBasis != null && product.priceBasis !== 'pack')
  ) {
    return null
  }
  const candidates = db
    .prepare(`
    SELECT DISTINCT reference FROM priceObservations
    WHERE supplierId = ? AND currency = 'EUR'
      AND variant IS ? AND packaging IS ? AND taxBasis IS ?
      AND (reference = ? OR sourceUrl = ?)
      AND (sourceUrl IS NULL OR ? IS NULL OR sourceUrl = ?)
    LIMIT 2
  `)
    .all(
      supplierId,
      variant ?? null,
      packaging ?? null,
      taxBasis ?? null,
      reference ?? null,
      sourceUrl ?? null,
      sourceUrl ?? null,
      sourceUrl ?? null
    )
  if (candidates.length !== 1 || typeof candidates[0]?.reference !== 'string') {
    return null
  }
  const sharedIdentity = db
    .prepare(`
    SELECT 1 FROM supplierCatalogueProducts
    WHERE supplierId = ? AND id <> ? AND json_valid(document)
      AND json_extract(document, '$.variant') IS ? AND json_extract(document, '$.packaging') IS ?
      AND (json_extract(document, '$.reference') = ? OR json_extract(document, '$.sourceUrl') = ?)
    LIMIT 1
  `)
    .get(supplierId, id, variant ?? null, packaging ?? null, reference ?? null, sourceUrl ?? null)
  return sharedIdentity ? null : candidates[0].reference
}

export function readCataloguePriceLinks(
  db: Database,
  profileId: string,
  product: PegolottiCatalogueProduct,
  now = new Date()
): PegolottiCataloguePriceLink[] {
  const { supplierId } = product
  const links: PegolottiCataloguePriceLink[] = []
  const reference = cataloguePortalReference(db, product)
  const portal =
    reference &&
    readPortalPriceMovements(db, [supplierId], 'all', now, reference).find(
      (price) =>
        (price.variant ?? null) === (product.variant ?? null) &&
        (price.packaging ?? null) === (product.packaging ?? null) &&
        (price.taxBasis ?? null) === (product.taxBasis ?? null) &&
        (!price.sourceUrl || !product.sourceUrl || price.sourceUrl === product.sourceUrl)
    )
  if (portal) {
    links.push({
      source: 'portal',
      observedAt: portal.observedAt,
      focus: { profileId, supplierId, reference: portal.reference, revision: portal.revision }
    })
  }
  for (const source of ['order', 'invoice'] as const) {
    const [movement] = readSupplierDocumentPriceMovements(
      db,
      [supplierId],
      'all',
      source,
      now,
      product.id
    )
    if (movement) {
      links.push({
        source,
        observedAt: movement.observedAt,
        focus: {
          profileId,
          supplierId,
          source,
          documentId: movement.document.id,
          line: movement.document.line
        }
      })
    }
  }
  return links
}

export function readSupplierPriceHistory(
  db: Database,
  ids: readonly PegolottiSupplierId[],
  supplierId: PegolottiSupplierId,
  reference: string
): PegolottiPriceObservation[] {
  return db
    .prepare(`
      SELECT supplierId, reference, revision, name, unit, amountCents, currency, observedAt,
        taxBasis, sourceUrl, variant, packaging, promotion, category
      FROM priceObservations WHERE supplierId = ? AND reference = ? AND currency = 'EUR'
      ORDER BY revision
    `)
    .all(supplierId, reference)
    .map((row) => ({ ...readPrice(row, ids), revision: Number(row.revision) }))
}

export function readSupplierPriceSeries(
  db: Database,
  ids: readonly PegolottiSupplierId[],
  query: PegolottiPriceSeriesQuery,
  now = new Date()
): PegolottiPriceSeriesPoint[] {
  if (!ids.includes(query.supplierId)) {
    return []
  }
  if (query.source !== 'portal') {
    return readSupplierDocumentPriceSeries(db, query, now)
  }
  const history = readSupplierPriceHistory(db, ids, query.supplierId, query.reference)
  const anchor = history.find((price) => price.revision === query.revision)
  const latest = now.toISOString()
  if (!anchor || anchor.observedAt > latest) {
    return []
  }
  return history
    .filter((price) => price.observedAt <= latest && comparablePegolottiPrices(price, anchor))
    .sort((a, b) => a.observedAt.localeCompare(b.observedAt) || a.revision - b.revision)
    .map((price) => ({
      observedAt: price.observedAt,
      amountMicros: price.amountCents * 10_000,
      selected: price.revision === query.revision
    }))
}

export function readSupplierPriceMovements(
  db: Database,
  ids: readonly PegolottiSupplierId[],
  days: PegolottiPricePeriod,
  source: PegolottiPriceSource = 'all',
  now = new Date()
): PegolottiHistoricalPriceMovement[] {
  if (!ids.length) {
    return []
  }
  if (source === 'portal') {
    return readPortalPriceMovements(db, ids, days, now)
  }
  db.exec('BEGIN')
  try {
    return source === 'all'
      ? readSupplierTimelineMovements(db, ids, days, now)
      : readSupplierDocumentPriceMovements(db, ids, days, source, now)
  } finally {
    db.exec('ROLLBACK')
  }
}

function readPortalPriceMovements(
  db: Database,
  ids: readonly PegolottiSupplierId[],
  days: PegolottiPricePeriod,
  now: Date,
  reference?: string
) {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  if (days !== 'all') {
    start.setDate(start.getDate() - (days - 1))
  }
  const dateRange = days === 'all' ? '<= ?' : 'BETWEEN ? AND ?'
  const dates = days === 'all' ? [now.toISOString()] : [start.toISOString(), now.toISOString()]
  const placeholders = ids.map(() => '?').join(', ')

  return db
    .prepare(`
      SELECT observed.supplierId, observed.reference, observed.revision, observed.name,
        observed.unit, observed.amountCents, observed.observedAt, observed.taxBasis,
        observed.sourceUrl, observed.variant, observed.packaging, observed.promotion, observed.category,
        baseline.amountCents AS previousAmountCents
      FROM priceObservations AS observed
      JOIN priceObservations AS baseline ON baseline.rowid = (
        SELECT previous.rowid FROM priceObservations AS previous
        WHERE previous.supplierId = observed.supplierId AND previous.reference = observed.reference
          AND previous.revision < observed.revision AND previous.observedAt <= observed.observedAt
          AND previous.unit = observed.unit AND previous.currency = observed.currency
          AND previous.taxBasis IS observed.taxBasis AND previous.variant IS observed.variant
          AND previous.packaging IS observed.packaging
        ORDER BY previous.revision DESC LIMIT 1
      )
      WHERE observed.observedAt ${dateRange} AND observed.currency = 'EUR'
        AND observed.supplierId IN (${placeholders}) AND observed.amountCents <> baseline.amountCents
        ${reference === undefined ? '' : 'AND observed.reference = ?'}
      ORDER BY observed.observedAt DESC, observed.supplierId, observed.reference, observed.revision DESC
    `)
    .all(...dates, ...ids, ...(reference === undefined ? [] : [reference]))
    .map((row) => ({
      ...readPrice(row, ids),
      previousAmountCents: Number(row.previousAmountCents),
      revision: Number(row.revision)
    }))
}
