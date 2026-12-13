import type { PegolottiHabitualNeed } from '../../shared/pegolotti-basket-habitual-needs'
import { PEGOLOTTI_BASKET_MAX_NEEDS } from '../../shared/pegolotti-basket-draft-edit'
import type { PegolottiPurchaseStatistic } from '../../shared/pegolotti-purchase-statistics'
import type Database from '../sqlite/sync-database'
import { readRestaurantPurchaseStatistics } from './restaurant-purchase-statistics'

/** The reference offer whose minimum and order step the usual quantity is rounded to. */
export type HabitualNeedPack = {
  quantityPerPack: number
  minQuantity: number | null
  quantityStep: number | null
}

const DAY = 86_400_000
const MINIMUM_ORDERS = 3
// Proposed a few days early so the delivery can arrive before the article runs out.
const LEAD_DAYS = 3
// Not reordered for three usual intervals: the restaurant probably stopped buying it.
const STALE_CADENCES = 3
const MAX_QUANTITY = 10_000

const dayNumber = (date: string) =>
  Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / DAY

const isoDay = (day: number) => new Date(day * DAY).toISOString().slice(0, 10)

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

function roundedQuantity(usual: number, unit: string, pack: HabitualNeedPack | undefined) {
  let quantity = usual
  if (pack) {
    const base = pack.minQuantity ?? 0
    const step = pack.quantityStep || 1
    const packs = usual / pack.quantityPerPack
    const count = packs <= base ? base : base + Math.ceil((packs - base) / step - 1e-9) * step
    quantity = count * pack.quantityPerPack
  }
  return unit === 'piece'
    ? Math.ceil(quantity - 1e-9)
    : Math.ceil(Math.round(quantity * 1e6) / 1e3) / 1e3
}

/** Articles bought at a steady rhythm whose next usual order falls due, most overdue first. */
export function proposeHabitualNeeds(
  statistics: readonly Pick<PegolottiPurchaseStatistic, 'product' | 'evidence'>[],
  packs: ReadonlyMap<string, HabitualNeedPack>,
  today: string
): PegolottiHabitualNeed[] {
  const now = dayNumber(today)
  const needs: PegolottiHabitualNeed[] = []
  for (const { product, evidence } of statistics) {
    const byDay = new Map<number, number | null>()
    for (const { date, quantity } of evidence) {
      if (!date || dayNumber(date) > now) {
        continue
      }
      const day = dayNumber(date)
      const previous = byDay.get(day)
      byDay.set(
        day,
        previous === undefined
          ? quantity
          : previous === null || quantity === null
            ? null
            : previous + quantity
      )
    }
    const days = [...byDay.keys()].sort((a, b) => a - b)
    const quantities = [...byDay.values()].filter((value): value is number => (value ?? 0) > 0)
    if (days.length < MINIMUM_ORDERS || quantities.length < MINIMUM_ORDERS - 1) {
      continue
    }
    const cadenceDays = Math.max(
      1,
      Math.round(median(days.slice(1).map((day, i) => day - days[i]!)))
    )
    const last = days.at(-1)!
    if (last + cadenceDays > now + LEAD_DAYS || now - last > STALE_CADENCES * cadenceDays) {
      continue
    }
    const usualQuantity = median(quantities)
    const quantity = roundedQuantity(usualQuantity, product.unit, packs.get(product.id))
    if (!(quantity > 0 && quantity <= MAX_QUANTITY)) {
      continue
    }
    needs.push({
      product,
      quantity,
      usualQuantity,
      cadenceDays,
      lastOrderedOn: isoDay(last),
      dueOn: isoDay(last + cadenceDays),
      orders: days.length
    })
  }
  return needs
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.product.name.localeCompare(b.product.name))
    .slice(0, PEGOLOTTI_BASKET_MAX_NEEDS)
}

/** Each article's default reference, or else its latest exact offer, with a known pack size. */
export function readHabitualNeedPacks(db: Database): Map<string, HabitualNeedPack> {
  const finite = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
  const packs = new Map<string, HabitualNeedPack>()
  const rows = db
    .prepare(`
      SELECT offer.productId, offer.quantityPerPack,
        CASE WHEN json_valid(catalogue.document)
          THEN json_extract(catalogue.document, '$.minQuantity') END AS minQuantity,
        CASE WHEN json_valid(catalogue.document)
          THEN json_extract(catalogue.document, '$.quantityStep') END AS quantityStep
      FROM restaurantProductOffers AS offer
      LEFT JOIN supplierCatalogueProducts AS catalogue
        ON catalogue.supplierId = offer.supplierId AND catalogue.id = offer.supplierProductId
      LEFT JOIN restaurantProductDefaultReferences AS reference
        ON reference.productId = offer.productId AND reference.endedAt IS NULL
          AND reference.offerLinkId = offer.id
      WHERE offer.kind = 'exact' AND offer.endedAt IS NULL AND offer.quantityPerPack IS NOT NULL
      ORDER BY offer.productId, reference.id IS NULL, offer.linkedAt DESC, offer.id
    `)
    .all()
  for (const row of rows) {
    const productId = String(row.productId)
    const quantityPerPack = finite(row.quantityPerPack)
    if (packs.has(productId) || quantityPerPack === null) {
      continue
    }
    packs.set(productId, {
      quantityPerPack,
      minQuantity: finite(row.minQuantity),
      quantityStep: finite(row.quantityStep)
    })
  }
  return packs
}

export function readRestaurantHabitualNeeds(db: Database, today: string): PegolottiHabitualNeed[] {
  db.exec('BEGIN')
  try {
    const { products } = readRestaurantPurchaseStatistics(db, 'all')
    return proposeHabitualNeeds(products, readHabitualNeedPacks(db), today)
  } finally {
    db.exec('ROLLBACK')
  }
}
