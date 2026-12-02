import type { PegolottiPriceRow } from './pegolotti'

const productNames = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' })

function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\p{M}'’]/gu, '')
    .toLocaleLowerCase('fr')
}

export function pegolottiRecordSearch(query: string) {
  const terms = fold(query.trim()).split(/\s+/).filter(Boolean)
  return (...fields: (string | null | undefined)[]): boolean => {
    const text = fold(fields.filter(Boolean).join(' '))
    return terms.every((term) => text.includes(term))
  }
}

export function pegolottiRecordWithinDates(
  value: string | null | undefined,
  from?: string,
  to?: string
): boolean {
  const date = value?.slice(0, 10)
  return (
    (!from || (date !== undefined && date >= from)) && (!to || (date !== undefined && date <= to))
  )
}

function priceDifference(price: PegolottiPriceRow): number | null {
  if ('amountMicros' in price) {
    return (price.amountMicros - price.previousAmountMicros) / 10_000
  }
  return price.previousAmountCents === null ? null : price.amountCents - price.previousAmountCents
}

function hasPriceMovement(price: PegolottiPriceRow, movement: string): boolean {
  const difference = priceDifference(price)
  switch (movement) {
    case 'increase':
      return difference !== null && difference > 0
    case 'decrease':
      return difference !== null && difference < 0
    default:
      return difference !== null && difference !== 0
  }
}

function compareRecent(a: PegolottiPriceRow, b: PegolottiPriceRow): number {
  return b.observedAt.localeCompare(a.observedAt) || productNames.compare(a.name, b.name)
}

function orderPrices(sort: string): (a: PegolottiPriceRow, b: PegolottiPriceRow) => number {
  if (sort === 'name') {
    return (a, b) => productNames.compare(a.name, b.name) || compareRecent(a, b)
  }
  if (sort === 'variation') {
    return (a, b) => {
      const left = priceDifference(a) ?? -Infinity
      const right = priceDifference(b) ?? -Infinity
      return right - left || compareRecent(a, b)
    }
  }
  return compareRecent
}

export function selectPegolottiPriceRows<T extends PegolottiPriceRow>(
  prices: readonly T[],
  includeSupplier: (id: T['supplierId']) => boolean,
  supplierNames: ReadonlyMap<string, string>,
  { movement, query, sort }: { movement: string; query: string; sort: string }
): T[] {
  const search = pegolottiRecordSearch(query)
  return prices
    .filter(
      (price) =>
        includeSupplier(price.supplierId) &&
        hasPriceMovement(price, movement) &&
        search(
          price.name,
          price.reference,
          supplierNames.get(price.supplierId),
          price.category,
          price.variant,
          price.packaging,
          'document' in price ? price.document.label : undefined
        )
    )
    .sort(orderPrices(sort))
}
