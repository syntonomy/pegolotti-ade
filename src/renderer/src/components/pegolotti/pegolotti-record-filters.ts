import {
  isPegolottiLiveSupplierId,
  type PegolottiInvoice,
  type PegolottiLiveSupplierId
} from '../../../../shared/pegolotti'
export { pegolottiRecordSearch } from '../../../../shared/pegolotti-price-record-filters'

export function pegolottiSelectedSupplierId(value: unknown): PegolottiLiveSupplierId | undefined {
  return value !== 'all' && isPegolottiLiveSupplierId(value) ? value : undefined
}

export const priceMovementOptions = [
  ['all', 'Hausses et baisses'],
  ['increase', 'En hausse'],
  ['decrease', 'En baisse']
] as const

export const invoicePeriods = [
  ['all', 'Toutes les dates'],
  ['days30', '30 derniers jours'],
  ['days90', '90 derniers jours'],
  ['year', 'Cette année'],
  ['undated', 'Date inconnue']
] as const

function calendarDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return [date.getFullYear(), month, day].join('-')
}

export function invoicePeriodFilter(period: string, today = new Date()) {
  if (period === 'undated') {
    return (invoice: PegolottiInvoice) => !invoice.issuedOn
  }
  if (period === 'all') {
    return () => true
  }

  const end = calendarDate(today)
  const start = new Date(today)
  if (period === 'year') {
    start.setMonth(0, 1)
  } else {
    start.setDate(start.getDate() - (period === 'days30' ? 29 : 89))
  }
  const earliest = calendarDate(start)
  return ({ issuedOn }: PegolottiInvoice) => {
    const date = issuedOn?.slice(0, 10)
    return date !== undefined && date >= earliest && date <= end
  }
}

export function sortPegolottiInvoices(
  invoices: PegolottiInvoice[],
  sort: string
): PegolottiInvoice[] {
  return invoices.toSorted((a, b) => {
    if (a.issuedOn && b.issuedOn) {
      return sort === 'oldest'
        ? a.issuedOn.localeCompare(b.issuedOn)
        : b.issuedOn.localeCompare(a.issuedOn)
    }
    return Number(Boolean(b.issuedOn)) - Number(Boolean(a.issuedOn))
  })
}
