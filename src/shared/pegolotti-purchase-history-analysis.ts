import type { PegolottiLiveSupplierId } from './pegolotti'
import type {
  PegolottiPurchaseEvidence,
  PegolottiPurchaseEvidenceLine
} from './pegolotti-purchase-statistics'

const calendarDayMs = 86_400_000

export type PurchaseHistoryCoverage = { known: number; total: number }

type PriceTotals = { amountHtCents: number; quantity: number }

function orderDay(value: string | null): string | null {
  const day = value?.slice(0, 10)
  return day && Number.isFinite(Date.parse(day)) ? day : null
}

function hasValue(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value >= 0
}

function groupPurchases(orders: readonly PegolottiPurchaseEvidence[]) {
  const suppliers = new Map<PegolottiLiveSupplierId, Map<string, PegolottiPurchaseEvidence>>()
  for (const order of orders) {
    const supplierOrders =
      suppliers.get(order.supplierId) ?? new Map<string, PegolottiPurchaseEvidence>()
    if (!supplierOrders.has(order.orderId)) {
      supplierOrders.set(order.orderId, order)
    }
    suppliers.set(order.supplierId, supplierOrders)
  }
  return suppliers
}

function orderCadence(days: Set<string>) {
  const dates = [...days].sort()
  const gaps = dates
    .slice(1)
    .map((date, index) => (Date.parse(date) - Date.parse(dates[index]!)) / calendarDayMs)
  const sortedGaps = gaps.toSorted((a, b) => a - b)
  const middle = Math.floor(sortedGaps.length / 2)
  return {
    firstDate: dates[0] ?? null,
    lastDate: dates.at(-1) ?? null,
    purchaseDays: dates.length,
    medianGapDays: sortedGaps.length
      ? (sortedGaps[middle]! + sortedGaps[Math.floor((sortedGaps.length - 1) / 2)]!) / 2
      : null,
    lastGapDays: gaps.at(-1) ?? null
  }
}

function datedUnitPrices(prices: Map<PegolottiLiveSupplierId, Map<string, PriceTotals>>) {
  const daily = [...prices]
    .flatMap(([supplierId, days]) =>
      [...days].map(([date, { amountHtCents, quantity }]) => ({
        supplierId,
        date,
        rateHtCents: amountHtCents / quantity
      }))
    )
    .sort((a, b) => b.date.localeCompare(a.date))
  const latest = daily[0] && daily[0].date !== daily[1]?.date ? daily[0] : null
  return {
    latest,
    previousSameSupplier: latest
      ? (daily.find(
          ({ date, supplierId }) => date < latest.date && supplierId === latest.supplierId
        ) ?? null)
      : null
  }
}

function summarizeOrders(orders: readonly PegolottiPurchaseEvidence[]) {
  let reconstructedOrders = 0
  let undatedOrders = 0
  let totalLines = 0
  let amountLines = 0
  let quantityLines = 0
  let comparableLines = 0
  let amountHtCents = 0
  let quantity = 0
  let completeOrders = 0
  let completeOrdersAmount = 0
  let comparableHtCents = 0
  let comparableQuantity = 0
  let minHtCents = Infinity
  let maxHtCents = -Infinity
  const days = new Set<string>()
  const pricesBySupplierDay = new Map<PegolottiLiveSupplierId, Map<string, PriceTotals>>()

  for (const order of orders) {
    reconstructedOrders += Number(order.orderProvenance === 'reconstructed')
    const day = orderDay(order.date)
    if (day) {
      days.add(day)
    } else {
      undatedOrders++
    }

    const lines = order.lines?.length ? order.lines : null
    const observations = lines ?? [
      { amountHtCents: order.amountHtCents, storeQuantity: order.quantity }
    ]
    let missingAmount = false
    let orderAmount = 0
    for (const observation of observations) {
      const { amountHtCents: amount, storeQuantity } = observation
      totalLines++
      if (hasValue(amount)) {
        amountHtCents += amount
        orderAmount += amount
        amountLines++
      } else {
        missingAmount = true
      }
      if (hasValue(storeQuantity)) {
        quantity += storeQuantity
        quantityLines++
      }
      if (!lines || !hasValue(amount) || !hasValue(storeQuantity) || storeQuantity === 0) {
        continue
      }
      comparableLines++
      comparableHtCents += amount
      comparableQuantity += storeQuantity
      minHtCents = Math.min(minHtCents, amount / storeQuantity)
      maxHtCents = Math.max(maxHtCents, amount / storeQuantity)
      if (day) {
        const prices = pricesBySupplierDay.get(order.supplierId) ?? new Map<string, PriceTotals>()
        const price = prices.get(day) ?? { amountHtCents: 0, quantity: 0 }
        price.amountHtCents += amount
        price.quantity += storeQuantity
        prices.set(day, price)
        pricesBySupplierDay.set(order.supplierId, prices)
      }
    }
    if (lines && !missingAmount) {
      completeOrders++
      completeOrdersAmount += orderAmount
    }
  }

  return {
    orderCount: orders.length,
    reconstructedOrders,
    undatedOrders,
    amountHtCents: amountLines ? amountHtCents : null,
    amountCoverage: { known: amountLines, total: totalLines },
    quantity: quantityLines ? quantity : null,
    quantityCoverage: { known: quantityLines, total: totalLines },
    completeOrderAmountAverageHtCents: completeOrders
      ? completeOrdersAmount / completeOrders
      : null,
    cadence: orderCadence(days),
    unitPrice: {
      weightedHtCents: comparableQuantity ? comparableHtCents / comparableQuantity : null,
      minHtCents: comparableLines ? minHtCents : null,
      maxHtCents: comparableLines ? maxHtCents : null,
      knownLines: comparableLines,
      totalLines,
      ...datedUnitPrices(pricesBySupplierDay)
    }
  }
}

export function summarizePurchaseHistory(orders: readonly PegolottiPurchaseEvidence[]) {
  const grouped = [...groupPurchases(orders)].map(([supplierId, purchases]) => ({
    supplierId,
    orders: [...purchases.values()]
  }))
  const suppliers = grouped
    .map(({ supplierId, orders: supplierOrders }) => ({
      supplierId,
      ...summarizeOrders(supplierOrders)
    }))
    .sort(
      (a, b) => (b.amountHtCents ?? -1) - (a.amountHtCents ?? -1) || b.orderCount - a.orderCount
    )
  return { ...summarizeOrders(grouped.flatMap(({ orders: purchases }) => purchases)), suppliers }
}

type ReferencePriceAtDate = { date: string; htMicros: number }

export type PegolottiPurchaseReferencePrice = {
  supplierId: PegolottiLiveSupplierId
  reference: string
  name: string
  billingUnit: string | null
  printedPackQuantity: string | null
  orderCount: number
  minHtMicros: number
  maxHtMicros: number
  weightedHtMicros: number | null
  knownQuantity: number | null
  latest: ReferencePriceAtDate | null
  previous: ReferencePriceAtDate | null
}

type ReferencePriceGroup = Omit<
  PegolottiPurchaseReferencePrice,
  'orderCount' | 'latest' | 'previous' | 'weightedHtMicros' | 'knownQuantity'
> & {
  orderIds: Set<string>
  byDay: Map<string, Set<number>>
  paid: PriceTotals
}

function referenceGroupLine(line: PegolottiPurchaseEvidenceLine) {
  const reference = line.reference?.trim().toUpperCase()
  const billingUnit = line.billingUnit?.trim() || null
  const name = line.name.trim()
  const { unitPriceMicros, taxBasis } = line
  const pack = Number(line.printedPackQuantity?.replace(',', '.'))
  const printedPackQuantity = Number.isFinite(pack) && pack > 0 ? String(pack) : null
  if (
    !reference ||
    !name ||
    taxBasis !== 'HT' ||
    !hasValue(unitPriceMicros) ||
    (!billingUnit && !printedPackQuantity)
  ) {
    return null
  }
  return { reference, name, billingUnit, printedPackQuantity, unitPriceMicros }
}

function referenceText(value: string | null): string | null {
  return value?.normalize('NFC').replace(/\s+/gu, ' ').toLocaleLowerCase('fr') ?? null
}

function finalizeReferencePrice({
  orderIds,
  byDay,
  paid,
  ...group
}: ReferencePriceGroup): PegolottiPurchaseReferencePrice {
  const daily = [...byDay].sort(([a], [b]) => b.localeCompare(a))
  const first = daily[0]
  const latest =
    first && first[1].size === 1
      ? { date: first[0], htMicros: first[1].values().next().value! }
      : null
  const prior =
    latest &&
    daily.find(
      ([date, values]) => date < latest.date && values.size === 1 && !values.has(latest.htMicros)
    )
  const previous = prior ? { date: prior[0], htMicros: prior[1].values().next().value! } : null
  return {
    ...group,
    orderCount: orderIds.size,
    weightedHtMicros: paid.quantity
      ? Math.round((paid.amountHtCents * 10_000) / paid.quantity)
      : null,
    knownQuantity: paid.quantity || null,
    latest,
    previous
  }
}

export function summarizePurchaseReferencePrices(
  orders: readonly PegolottiPurchaseEvidence[]
): PegolottiPurchaseReferencePrice[] {
  const groups = new Map<string, ReferencePriceGroup>()
  for (const [supplierId, supplierOrders] of groupPurchases(orders)) {
    for (const order of supplierOrders.values()) {
      const day = orderDay(order.date)
      for (const line of order.lines ?? []) {
        const reading = referenceGroupLine(line)
        if (!reading) {
          continue
        }
        const { reference, name, billingUnit, printedPackQuantity, unitPriceMicros } = reading
        const key = JSON.stringify([
          supplierId,
          reference,
          referenceText(name),
          referenceText(billingUnit),
          printedPackQuantity
        ])
        const group = groups.get(key) ?? {
          supplierId,
          reference,
          name,
          billingUnit,
          printedPackQuantity,
          orderIds: new Set<string>(),
          byDay: new Map<string, Set<number>>(),
          paid: { amountHtCents: 0, quantity: 0 },
          minHtMicros: unitPriceMicros,
          maxHtMicros: unitPriceMicros
        }
        group.orderIds.add(order.orderId)
        group.minHtMicros = Math.min(group.minHtMicros, unitPriceMicros)
        group.maxHtMicros = Math.max(group.maxHtMicros, unitPriceMicros)
        if (
          hasValue(line.amountHtCents) &&
          hasValue(line.orderedQuantity) &&
          line.orderedQuantity > 0
        ) {
          group.paid.amountHtCents += line.amountHtCents
          group.paid.quantity += line.orderedQuantity
        }
        if (day) {
          const values = group.byDay.get(day) ?? new Set<number>()
          values.add(unitPriceMicros)
          group.byDay.set(day, values)
        }
        groups.set(key, group)
      }
    }
  }
  return [...groups.values()]
    .map(finalizeReferencePrice)
    .sort(
      (a, b) =>
        b.orderCount - a.orderCount || (b.latest?.date ?? '').localeCompare(a.latest?.date ?? '')
    )
}
