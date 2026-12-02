import {
  isPegolottiLiveSupplierId,
  type PegolottiDocumentPriceAnchor,
  type PegolottiDocumentPriceMovement,
  type PegolottiDocumentPriceQuery,
  type PegolottiDocumentPriceSource,
  type PegolottiOrderLine,
  type PegolottiPricePeriod,
  type PegolottiPriceSeriesPoint,
  type PegolottiSupplierId
} from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import { foldCatalogueText } from './supplier-catalogue'
import { invoiceDate } from './supplier-invoice-text'
import { readOrderCatalogueMatches } from './supplier-order-catalogue'
import { supplierOrderLineSchema } from './supplier-orders'
import { isSupplierMerchandiseLine } from './supplier-purchase-line'
import { documentUnitPrice, packagingEvidence } from './supplier-document-price-evidence'
export { documentUnitPrice, packagingEvidence } from './supplier-document-price-evidence'

type DocumentPrice = Omit<
  PegolottiDocumentPriceMovement,
  'source' | 'previousAmountCents' | 'previousAmountMicros' | 'previousDocument'
> & { matchesCatalogue?: boolean }

export type DocumentPriceIdentity = {
  catalogueProductId: string | null
  line: PegolottiOrderLine
  sample: DocumentPrice
}

function chronologicalPrices(byDay: Map<string, DocumentPrice | null>): (DocumentPrice | null)[] {
  return [...byDay]
    .sort(([first], [second]) => first.localeCompare(second))
    .map(([, price]) => price)
}

export function calendarDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

export function readSupplierDocumentPriceGroups(
  db: Database,
  ids: readonly PegolottiSupplierId[],
  source: PegolottiDocumentPriceSource,
  today: string,
  anchor?: PegolottiDocumentPriceAnchor,
  catalogueProductId?: string,
  identities?: Map<string, DocumentPriceIdentity>
) {
  const placeholders = ids.map(() => '?').join(', ')
  const rows = db
    .prepare(
      source === 'order'
        ? `
    SELECT supplierId, id, reference AS label, orderedOn AS date, NULL AS otherDate, status,
      linesJson AS lines
    FROM supplierOrders
    WHERE supplierId IN (${placeholders}) AND source = 'portal' AND detailsStatus = 'available'
      AND orderedOn IS NOT NULL AND json_valid(linesJson)
    ORDER BY supplierId, orderedOn, id
  `
        : `
    SELECT invoice.supplierId, invoice.id,
      coalesce(analysis.number, invoice.number, invoice.fileName) AS label,
      coalesce(analysis.issuedOn, invoice.issuedOn) AS date, invoice.issuedOn AS otherDate, NULL AS status,
      json_extract(analysis.result, '$.lines') AS lines
    FROM invoices AS invoice JOIN supplierInvoiceAnalyses AS analysis
      ON analysis.supplierId = invoice.supplierId AND analysis.invoiceId = invoice.id
    WHERE invoice.supplierId IN (${placeholders}) AND invoice.currency = 'EUR'
      AND analysis.status IN ('complete', 'partial') AND json_valid(analysis.result)
      AND json_extract(analysis.result, '$.documentType') = 'invoice'
      AND NOT EXISTS (
        SELECT 1 FROM supplierInvoiceInactiveDocuments AS inactive
        WHERE inactive.supplierId = invoice.supplierId AND inactive.invoiceId = invoice.id
      )
    ORDER BY invoice.supplierId, date, invoice.id
  `
    )
    .all(...ids)
  const findProduct = readOrderCatalogueMatches(db)
  const readProduct = db.prepare(`
    SELECT json_extract(document, '$.category') AS category
    FROM supplierCatalogueProducts WHERE supplierId = ? AND id = ? AND json_valid(document)
  `)
  const series = new Map<string, Map<string, DocumentPrice | null>>()
  for (const row of rows) {
    const supplierId = row.supplierId
    const date = typeof row.date === 'string' ? invoiceDate(row.date) : null
    if (
      !isPegolottiLiveSupplierId(supplierId) ||
      !date ||
      date > today ||
      (typeof row.otherDate === 'string' && invoiceDate(row.otherDate) !== date) ||
      (typeof row.status === 'string' &&
        /\b(?:annul|cancel|refus|rembours)\w*/.test(foldCatalogueText(row.status))) ||
      typeof row.lines !== 'string' ||
      typeof row.id !== 'string' ||
      typeof row.label !== 'string'
    ) {
      continue
    }
    const lines: unknown = JSON.parse(row.lines)
    if (!Array.isArray(lines)) {
      continue
    }
    for (const [index, raw] of lines.entries()) {
      const result = supplierOrderLineSchema.safeParse(raw)
      if (!result.success || !isSupplierMerchandiseLine(result.data.name)) {
        continue
      }
      const line = result.data
      if (identities && raw.promotion === true) {
        continue
      }
      const price = documentUnitPrice(line)
      if (price === null) {
        continue
      }
      const { micros, quantity, totalCents } = price
      const reference = line.reference?.trim() || null
      const description = foldCatalogueText(line.name.normalize('NFKC')).trim().replace(/\s+/g, ' ')
      const { billingUnit, printedPackQuantity } = line
      // Compare the documented item even if it has since changed or disappeared from the shop.
      const key = JSON.stringify([
        supplierId,
        reference?.toUpperCase() ?? null,
        line.gtin ?? null,
        description,
        line.taxBasis,
        billingUnit ? foldCatalogueText(billingUnit).replace(/\(s\)$/i, '') : null,
        printedPackQuantity ? Number(printedPackQuantity.replace(',', '.')) : null
      ])
      const byDay = series.get(key) ?? new Map<string, DocumentPrice | null>()
      series.set(key, byDay)
      const sameDay = byDay.get(date)
      const selectedLine = anchor?.documentId === row.id && anchor.line === index + 1
      if (sameDay !== undefined && (!selectedLine || sameDay?.amountMicros !== micros)) {
        if (sameDay !== null && sameDay.amountMicros !== micros) {
          byDay.set(date, null)
        }
        continue
      }
      const page =
        source === 'invoice' &&
        typeof raw.page === 'number' &&
        Number.isSafeInteger(raw.page) &&
        raw.page > 0
          ? raw.page
          : undefined
      const match = findProduct(supplierId, line)
      const productId =
        (reference || line.gtin) && match.status === 'matched' ? match.productId : null
      const product =
        match.status === 'matched' ? readProduct.get(supplierId, match.productId) : null
      const packaging = packagingEvidence(line.name)
      const observation: DocumentPrice = {
        supplierId,
        name: line.name,
        reference,
        currency: 'EUR',
        observedAt: date,
        unit: source === 'invoice' ? 'Par unité facturée' : 'Par unité commandée',
        packaging,
        taxBasis: line.taxBasis,
        category: typeof product?.category === 'string' ? product.category : null,
        amountCents: micros / 10_000,
        amountMicros: micros,
        ...(catalogueProductId && { matchesCatalogue: productId === catalogueProductId }),
        document: {
          id: row.id,
          label: row.label,
          date,
          line: index + 1,
          quantity,
          totalCents,
          ...(billingUnit && { billingUnit }),
          ...(printedPackQuantity && { printedPackQuantity }),
          ...(page && { page })
        }
      }
      byDay.set(date, observation)
      if (identities && !identities.has(key)) {
        identities.set(key, {
          catalogueProductId: productId,
          line,
          sample: observation
        })
      }
    }
  }
  return series
}

export function readSupplierDocumentPriceMovements(
  db: Database,
  ids: readonly PegolottiSupplierId[],
  days: PegolottiPricePeriod,
  source: PegolottiDocumentPriceSource,
  now = new Date(),
  catalogueProductId?: string
): PegolottiDocumentPriceMovement[] {
  if (!ids.length) {
    return []
  }
  const start = new Date(now)
  if (days !== 'all') {
    start.setDate(start.getDate() - (days - 1))
  }
  const earliest = days === 'all' ? null : calendarDay(start)
  const result: PegolottiDocumentPriceMovement[] = []
  for (const byDay of readSupplierDocumentPriceGroups(
    db,
    ids,
    source,
    calendarDay(now),
    undefined,
    catalogueProductId
  ).values()) {
    let previous: DocumentPrice | null = null
    for (const price of chronologicalPrices(byDay)) {
      if (
        price &&
        previous &&
        (!catalogueProductId || (price.matchesCatalogue && previous.matchesCatalogue)) &&
        (earliest === null || price.observedAt >= earliest) &&
        price.amountMicros !== previous.amountMicros
      ) {
        const { matchesCatalogue: _matchesCatalogue, ...documentPrice } = price
        result.push({
          ...documentPrice,
          source,
          previousAmountCents: previous.amountCents,
          previousAmountMicros: previous.amountMicros,
          previousDocument: previous.document
        })
      }
      previous = price
    }
  }
  return result.sort((a, b) => b.observedAt.localeCompare(a.observedAt))
}

export function readSupplierDocumentPriceSeries(
  db: Database,
  query: PegolottiDocumentPriceQuery,
  now: Date
): PegolottiPriceSeriesPoint[] {
  const { prices = [], selected } = documentPriceSelection(db, query, now) ?? {}
  return prices.flatMap((price, index) =>
    price
      ? [
          {
            observedAt: price.observedAt,
            amountMicros: price.amountMicros,
            document: price.document,
            selected: index === selected
          }
        ]
      : []
  )
}

function documentPriceSelection(db: Database, query: PegolottiDocumentPriceQuery, now: Date) {
  const today = calendarDay(now)
  for (const byDay of readSupplierDocumentPriceGroups(
    db,
    [query.supplierId],
    query.source,
    today,
    query
  ).values()) {
    const points = chronologicalPrices(byDay)
    const anchor = points.findIndex(
      (price) => price?.document.id === query.documentId && price.document.line === query.line
    )
    if (anchor !== -1) {
      const start = points.lastIndexOf(null, anchor) + 1
      const stop = points.indexOf(null, anchor)
      return {
        prices: points.slice(start, stop === -1 ? undefined : stop),
        selected: anchor - start
      }
    }
  }
  return undefined
}

export function readSupplierDocumentPriceMovement(
  db: Database,
  query: PegolottiDocumentPriceQuery,
  now = new Date()
): PegolottiDocumentPriceMovement | null {
  const selection = documentPriceSelection(db, query, now)
  const price = selection?.prices[selection.selected]
  const previous = selection?.prices[selection.selected - 1]
  return price && previous && price.amountMicros !== previous.amountMicros
    ? {
        ...price,
        source: query.source,
        previousAmountCents: previous.amountCents,
        previousAmountMicros: previous.amountMicros,
        previousDocument: previous.document
      }
    : null
}
