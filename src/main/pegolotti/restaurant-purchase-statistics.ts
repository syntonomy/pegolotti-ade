import type { PegolottiLiveSupplierId, PegolottiOrderLine } from '../../shared/pegolotti'
import type {
  PegolottiPurchaseEvidenceLine,
  PegolottiPurchasePeriod,
  PegolottiPurchaseStatistic,
  PegolottiPurchaseStatistics
} from '../../shared/pegolotti-purchase-statistics'
import type Database from '../sqlite/sync-database'
import {
  readRestaurantOrderInvoiceLines,
  readRestaurantOrderLineLinks
} from './restaurant-order-line-links'
import { documentUnitPrice } from './supplier-document-prices'
import { readOrderReferenceEvidence } from './restaurant-store-reference-history'
import {
  readSupplierPurchases,
  type SupplierPurchaseOrderDocument
} from './supplier-purchase-documents'
import { merchandiseLinePositions, supplierLineFingerprint } from './supplier-purchase-lineage'

function calendarDay(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('-')
}

function inPeriod(period: PegolottiPurchasePeriod, now: Date): (date: string | null) => boolean {
  const today = calendarDay(now)
  const start = new Date(now)
  if (period !== 'all') {
    start.setDate(start.getDate() - (Number(period) - 1))
  }
  const first = period === 'all' ? null : calendarDay(start)
  return (date) =>
    date === null ? first === null : date <= today && (first === null || date >= first)
}

function sumKnown(previous: number | null, addition: number | null): number | null {
  return addition === null ? previous : (previous ?? 0) + addition
}

function amountBeforeTax(line: PegolottiOrderLine): number | null {
  return line.taxBasis === 'HT' && line.totalCents !== null && line.totalCents >= 0
    ? line.totalCents
    : null
}

function pricedOrderLine(ordered: PegolottiOrderLine, billed: PegolottiOrderLine[]) {
  if (ordered.quantity === null || !billed.length) {
    return ordered
  }
  let quantity = 0
  let amount = 0
  for (const line of billed) {
    const total = amountBeforeTax(line)
    if (line.quantity === null || total === null) {
      return ordered
    }
    quantity += line.quantity
    amount += total
  }
  if (!Number.isSafeInteger(amount) || Math.abs(quantity - ordered.quantity) > 0.000001) {
    return ordered
  }
  const price = billed[0]!
  const identicalUnitPrices = billed.every(
    (line) => documentUnitPrice(line)?.micros === documentUnitPrice(price)?.micros
  )
  return {
    ...ordered,
    totalCents: amount,
    taxBasis: 'HT' as const,
    promotion: billed.every((line) => line.promotion === price.promotion)
      ? price.promotion
      : undefined,
    unitPriceCents: identicalUnitPrices ? price.unitPriceCents : null,
    unitPriceDecimal: identicalUnitPrices ? price.unitPriceDecimal : undefined
  }
}

function lineEvidence(
  order: SupplierPurchaseOrderDocument,
  ordered: PegolottiOrderLine,
  priced: PegolottiOrderLine,
  position: number,
  storeQuantity: number | null
): PegolottiPurchaseEvidenceLine {
  return {
    supplierId: order.supplierId,
    source: 'order',
    documentId: order.id,
    documentLabel: order.label,
    documentDate: order.date,
    lineNumber: position,
    fingerprint: supplierLineFingerprint(ordered),
    name: ordered.name,
    reference: ordered.reference,
    billingUnit: ordered.billingUnit,
    printedPackQuantity: ordered.printedPackQuantity,
    taxBasis: priced.taxBasis,
    ...((ordered.promotion || priced.promotion) && { promotion: true }),
    unitPriceMicros: documentUnitPrice(priced)?.micros ?? null,
    amountHtCents: amountBeforeTax(priced),
    orderedQuantity: ordered.quantity,
    storeQuantity,
    originalLine: {
      name: ordered.name,
      reference: ordered.reference,
      gtin: ordered.gtin,
      quantity: ordered.quantity,
      billingUnit: ordered.billingUnit,
      printedPackQuantity: ordered.printedPackQuantity,
      unitPriceCents: ordered.unitPriceCents,
      unitPriceDecimal: ordered.unitPriceDecimal,
      totalCents: ordered.totalCents,
      taxBasis: ordered.taxBasis,
      promotion: ordered.promotion
    }
  }
}

export function readRestaurantPurchaseStatistics(
  db: Database,
  period: PegolottiPurchasePeriod,
  now = new Date(),
  focusProductId?: string,
  supplierIds?: ReadonlySet<PegolottiLiveSupplierId>
): PegolottiPurchaseStatistics {
  const { purchases, credits, invoicesToReview, mergedOrders } = readSupplierPurchases(
    db,
    supplierIds
  )
  const within = inPeriod(period, now)
  const readOrderLine = readRestaurantOrderLineLinks(db)
  const readInvoiceLines = readRestaurantOrderInvoiceLines(db)
  const referenceEvidence = focusProductId && readOrderReferenceEvidence(db, focusProductId)
  const byProduct = new Map<string, PegolottiPurchaseStatistic>()
  const coverage = {
    purchases: 0,
    purchasesWithoutLines: 0,
    matchedLines: 0,
    unmatchedLines: 0,
    undatedPurchases: 0,
    creditsExcluded: credits.filter(within).length,
    mergedOrdersExcluded: mergedOrders.filter(within).length,
    invoicesToReview: invoicesToReview.filter((date) => date === null || within(date)).length
  }
  for (const purchase of purchases) {
    const { order } = purchase
    if (order.date === null) {
      coverage.undatedPurchases += 1
    }
    if (!within(order.date)) {
      continue
    }
    coverage.purchases += 1
    const orderLines = merchandiseLinePositions(order)
    if (!orderLines.length) {
      coverage.purchasesWithoutLines += 1
    }
    const invoiceLines =
      order.provenance === 'portal'
        ? readInvoiceLines(purchase)
        : new Map<number, PegolottiOrderLine[]>()
    const currentOrder = new Map<
      string,
      {
        quantity: number | null
        amountHtCents: number | null
        lines: PegolottiPurchaseEvidenceLine[]
      }
    >()
    for (const { line, position } of orderLines) {
      const link = readOrderLine(order.supplierId, order.id, position, line)
      if (!link) {
        coverage.unmatchedLines += 1
        continue
      }
      coverage.matchedLines += 1
      const { product, quantity } = link
      if (focusProductId && product.id !== focusProductId) {
        continue
      }
      const priced = pricedOrderLine(line, invoiceLines.get(position) ?? [])
      const amountHtCents = amountBeforeTax(priced)
      const summary = byProduct.get(product.id) ?? {
        product,
        purchases: 0,
        quantity: null,
        amountHtCents: null,
        quantityUnknown: 0,
        amountHtUnknown: 0,
        evidence: []
      }
      const entry = currentOrder.get(product.id) ?? {
        quantity: null,
        amountHtCents: null,
        lines: []
      }
      entry.quantity = sumKnown(entry.quantity, quantity)
      entry.amountHtCents = sumKnown(entry.amountHtCents, amountHtCents)
      if (referenceEvidence) {
        entry.lines.push({
          ...lineEvidence(order, line, priced, position, quantity),
          ...referenceEvidence(order.date, order.supplierId, line, link.offerLinkId)
        })
      }
      summary.quantity = sumKnown(summary.quantity, quantity)
      summary.amountHtCents = sumKnown(summary.amountHtCents, amountHtCents)
      summary.quantityUnknown += Number(quantity === null)
      summary.amountHtUnknown += Number(amountHtCents === null)
      currentOrder.set(product.id, entry)
      byProduct.set(product.id, summary)
    }
    for (const [productId, { quantity, amountHtCents, lines }] of currentOrder) {
      const summary = byProduct.get(productId)!
      summary.purchases += 1
      summary.evidence.push({
        id: purchase.id,
        orderId: order.id,
        orderReference: order.reference,
        orderProvenance: order.provenance,
        supplierId: order.supplierId,
        date: order.date,
        labels: [order.label],
        quantity,
        amountHtCents,
        ...(focusProductId && { lines })
      })
    }
  }
  const products = [...byProduct.values()].sort(
    (a, b) => b.purchases - a.purchases || a.product.name.localeCompare(b.product.name, 'fr')
  )
  for (const product of products) {
    const orderHistory = product.evidence.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
    product.evidence = focusProductId ? orderHistory : orderHistory.slice(0, 20)
  }
  return { ...coverage, products }
}
