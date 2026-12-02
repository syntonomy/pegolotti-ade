import type {
  PegolottiPurchaseEvidence,
  PegolottiPurchasePeriod
} from '../../../../shared/pegolotti-purchase-statistics'
import { summarizePurchaseHistory } from '../../../../shared/pegolotti-purchase-history-analysis'

export type PurchaseHistoryMetric = 'orders' | 'quantity' | 'amount' | 'unitPrice'
export type PurchaseHistoryRange = { from: string; through: string }
export type PurchaseHistoryBucketSelection = PurchaseHistoryRange & { key: string }
type Grain = 'day' | 'week' | 'month'
type PurchaseSummary = ReturnType<typeof summarizePurchaseHistory>
export type PurchaseHistoryBucket = PurchaseHistoryBucketSelection &
  Pick<
    PurchaseSummary,
    | 'orderCount'
    | 'quantity'
    | 'amountHtCents'
    | 'quantityCoverage'
    | 'amountCoverage'
    | 'unitPrice'
  >

const parisCalendarDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
})
const days = 86_400_000
const isoDay = (date: number) => new Date(date).toISOString().slice(0, 10)

export function purchaseHistoryWindow(period: PegolottiPurchasePeriod, now = new Date()) {
  const through = parisCalendarDay.format(now)
  const from =
    period === 'all' ? undefined : isoDay(Date.parse(through) - (Number(period) - 1) * days)
  return { from, through }
}

function bucketStart(date: number, grain: Grain): number {
  if (grain === 'month') {
    const day = new Date(date)
    return Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1)
  }
  return grain === 'week' ? date - ((new Date(date).getUTCDay() + 6) % 7) * days : date
}

function nextBucket(date: number, grain: Grain): number {
  if (grain === 'month') {
    const day = new Date(date)
    return Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 1)
  }
  return date + (grain === 'week' ? 7 : 1) * days
}

export function purchaseHistorySeries(
  orders: readonly PegolottiPurchaseEvidence[],
  period: PegolottiPurchasePeriod,
  now = new Date(),
  range?: PurchaseHistoryRange
) {
  const { from, through } = range ?? purchaseHistoryWindow(period, now)
  const duration = range
    ? (Date.parse(range.through) - Date.parse(range.from)) / days + 1
    : period === 'all'
      ? Infinity
      : Number(period)
  const grain: Grain = duration <= 14 ? 'day' : duration <= 120 ? 'week' : 'month'
  const populated = new Map<number, PegolottiPurchaseEvidence[]>()
  for (const order of orders) {
    const day = order.date?.slice(0, 10)
    const date = day ? Date.parse(day) : Number.NaN
    if (!day || !Number.isFinite(date) || day > through || (from && day < from)) {
      continue
    }
    const start = bucketStart(date, grain)
    const entry = populated.get(start)
    if (entry) {
      entry.push(order)
    } else {
      populated.set(start, [order])
    }
  }

  const buckets: PurchaseHistoryBucket[] = []
  if (populated.size === 0) {
    return { grain, buckets }
  }
  const first = from ? bucketStart(Date.parse(from), grain) : Math.min(...populated.keys())
  const last = from ? bucketStart(Date.parse(through), grain) : Math.max(...populated.keys())
  const empty = summarizePurchaseHistory([])
  for (let cursor = first; cursor <= last; cursor = nextBucket(cursor, grain)) {
    const orders = populated.get(cursor)
    const { orderCount, quantity, amountHtCents, quantityCoverage, amountCoverage, unitPrice } =
      orders ? summarizePurchaseHistory(orders) : empty
    const key = isoDay(cursor)
    const end = isoDay(nextBucket(cursor, grain) - days)
    buckets.push({
      key,
      from: from && key < from ? from : key,
      through: end > through ? through : end,
      orderCount,
      quantity: orderCount === 0 ? 0 : quantity,
      amountHtCents: orderCount === 0 ? 0 : amountHtCents,
      quantityCoverage,
      amountCoverage,
      unitPrice
    })
  }
  return { grain, buckets }
}
