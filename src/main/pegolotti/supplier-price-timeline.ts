import type {
  PegolottiPricePeriod,
  PegolottiPriceSeriesPoint,
  PegolottiPriceSeriesQuery,
  PegolottiSupplierId,
  PegolottiTimelinePriceMovement
} from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import {
  calendarDay,
  readSupplierDocumentPriceGroups,
  type DocumentPriceIdentity
} from './supplier-document-prices'
import {
  cataloguePortalKey,
  indexPortalPoints,
  portalKey,
  type PortalPoint
} from './supplier-price-timeline-identity'
import { readPrice } from './supplier-snapshot'

type Point = Omit<
  PegolottiTimelinePriceMovement,
  'previousAmountCents' | 'previousAmountMicros' | 'previousObservedAt'
>
type DatedPoint = { date: string; point: Point | null }
type Plateau = { point: Point; anchors: PegolottiPriceSeriesQuery[] }
function readPortalPoints(
  db: Database,
  ids: readonly PegolottiSupplierId[],
  now: Date
): PortalPoint[] {
  return db
    .prepare(`
      SELECT supplierId, reference, revision, name, unit, amountCents, observedAt,
        taxBasis, sourceUrl, variant, packaging, promotion, category
      FROM priceObservations WHERE supplierId IN (${ids.map(() => '?').join(', ')})
        AND currency = 'EUR' AND observedAt <= ? AND promotion IS NOT 'active'
      ORDER BY observedAt, revision
    `)
    .all(...ids, now.toISOString())
    .map((row) => {
      const price = readPrice(row, ids)
      return {
        ...price,
        amountMicros: price.amountCents * 10_000,
        anchor: {
          source: 'portal',
          supplierId: price.supplierId,
          reference: price.reference,
          revision: Number(row.revision)
        }
      }
    })
}

function readTimelineSegments(
  db: Database,
  ids: readonly PegolottiSupplierId[],
  now: Date,
  anchor?: PegolottiPriceSeriesQuery
): Plateau[][] {
  if (!ids.length) {
    return []
  }
  const groups = new Map<string, DatedPoint[]>()
  const append = (key: string, date: string, point: Point | null) => {
    const rows = groups.get(key)
    if (rows) {
      rows.push({ date, point })
    } else {
      groups.set(key, [{ date, point }])
    }
  }
  const portalPoints = readPortalPoints(db, ids, now)
  const byReference = indexPortalPoints(portalPoints, 'reference')
  const byUrl = indexPortalPoints(portalPoints, 'sourceUrl')
  for (const point of portalPoints) {
    append(portalKey(point), calendarDay(new Date(point.observedAt)), point)
  }
  const readCatalogue = db.prepare(`
    SELECT document FROM supplierCatalogueProducts WHERE supplierId = ? AND id = ? AND json_valid(document)
  `)
  const today = calendarDay(now)
  for (const source of ['order', 'invoice'] as const) {
    const identities = new Map<string, DocumentPriceIdentity>()
    const observations = readSupplierDocumentPriceGroups(
      db,
      ids,
      source,
      today,
      anchor?.source === source ? anchor : undefined,
      undefined,
      identities
    )
    for (const [identity, days] of observations) {
      const evidence = identities.get(identity)!
      const { sample, line, catalogueProductId } = evidence
      const product = catalogueProductId
        ? readCatalogue.get(sample.supplierId, catalogueProductId)
        : undefined
      const commonKey =
        product && typeof product.document === 'string'
          ? cataloguePortalKey(evidence, JSON.parse(product.document), byReference, byUrl)
          : undefined
      const comparableDocument =
        sample.taxBasis &&
        (line.reference || line.gtin) &&
        (line.billingUnit || sample.packaging || line.printedPackQuantity)
      const key =
        commonKey ?? JSON.stringify(['document', comparableDocument ? null : source, identity])
      for (const [date, price] of days) {
        const anchor = price && {
          source,
          supplierId: price.supplierId,
          documentId: price.document.id,
          line: price.document.line
        }
        if (!price || !anchor) {
          append(key, date, null)
          continue
        }
        const { document: _document, matchesCatalogue: _matchesCatalogue, ...point } = price
        append(key, date, { ...point, anchor })
      }
    }
  }
  return [...groups.values()].flatMap(segmentTimeline)
}

function segmentTimeline(observations: DatedPoint[]): Plateau[][] {
  const segments: Plateau[][] = [[]]
  const sorted = observations.sort((left, right) => left.date.localeCompare(right.date))
  const startSegment = () => {
    if (segments.at(-1)!.length) {
      segments.push([])
    }
  }
  const appendPoint = (point: Point) => {
    const segment = segments.at(-1)!
    const last = segment.at(-1)
    if (last?.point.amountMicros === point.amountMicros) {
      last.anchors.push(point.anchor)
    } else {
      segment.push({ point, anchors: [point.anchor] })
    }
  }
  for (let start = 0; start < sorted.length;) {
    const date = sorted[start]!.date
    let end = start + 1
    while (sorted[end]?.date === date) {
      end += 1
    }
    const day = sorted.slice(start, end).map(({ point }) => point)
    const points = day.filter((point): point is Point => point !== null)
    const timed = points.filter(({ anchor }) => anchor.source === 'portal')
    const ambiguous =
      day.includes(null) ||
      (timed.length !== points.length &&
        new Set(points.map(({ amountMicros }) => amountMicros)).size > 1)
    if (ambiguous) {
      // A dated document has no time within the day. Keep the ordered portal evidence.
      if (timed.length) {
        timed.forEach(appendPoint)
      } else {
        startSegment()
      }
    } else {
      points
        .sort((left, right) => left.observedAt.localeCompare(right.observedAt))
        .forEach(appendPoint)
    }
    start = end
  }
  return segments.filter((segment) => segment.length > 0)
}

function movement(point: Point, previous: Point): PegolottiTimelinePriceMovement {
  return {
    ...point,
    previousAmountCents: previous.amountCents,
    previousAmountMicros: previous.amountMicros,
    previousObservedAt: previous.observedAt
  }
}

function sameAnchor(left: PegolottiPriceSeriesQuery, right: PegolottiPriceSeriesQuery): boolean {
  return (
    left.source === right.source &&
    left.supplierId === right.supplierId &&
    (left.source === 'portal'
      ? right.source === 'portal' &&
        left.reference === right.reference &&
        left.revision === right.revision
      : right.source !== 'portal' &&
        left.documentId === right.documentId &&
        left.line === right.line)
  )
}

function selectTimeline(db: Database, query: PegolottiPriceSeriesQuery, now: Date) {
  for (const segment of readTimelineSegments(db, [query.supplierId], now, query)) {
    const index = segment.findIndex(({ anchors }) =>
      anchors.some((anchor) => sameAnchor(anchor, query))
    )
    if (index !== -1) {
      return { segment, index }
    }
  }
  return undefined
}

export function readSupplierTimelineMovements(
  db: Database,
  ids: readonly PegolottiSupplierId[],
  days: PegolottiPricePeriod,
  now = new Date()
): PegolottiTimelinePriceMovement[] {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  if (days !== 'all') {
    start.setDate(start.getDate() - days + 1)
  }
  const earliestDay = days === 'all' ? '' : calendarDay(start)
  const earliestTime = days === 'all' ? '' : start.toISOString()
  return readTimelineSegments(db, ids, now)
    .flatMap((segment) =>
      segment
        .slice(1)
        .flatMap(({ point }, index) =>
          point.observedAt < (point.anchor.source === 'portal' ? earliestTime : earliestDay)
            ? []
            : [movement(point, segment[index]!.point)]
        )
    )
    .sort((left, right) => right.observedAt.localeCompare(left.observedAt))
}

export function readSupplierTimelineSeries(
  db: Database,
  query: PegolottiPriceSeriesQuery,
  now = new Date()
): PegolottiPriceSeriesPoint[] {
  const selected = selectTimeline(db, query, now)
  return (
    selected?.segment.map(({ point }, index) => ({
      observedAt: point.observedAt,
      amountMicros: point.amountMicros,
      selected: index === selected.index
    })) ?? []
  )
}

export function readSupplierTimelineMovement(
  db: Database,
  query: PegolottiPriceSeriesQuery,
  now = new Date()
): PegolottiTimelinePriceMovement | null {
  const selected = selectTimeline(db, query, now)
  return selected && selected.index > 0
    ? movement(selected.segment[selected.index]!.point, selected.segment[selected.index - 1]!.point)
    : null
}
