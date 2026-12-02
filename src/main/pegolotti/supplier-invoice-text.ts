import type { PegolottiInvoiceAnalysis } from '../../shared/pegolotti'
import { parseEuroCents } from './supplier-html'

export type InvoiceLine = PegolottiInvoiceAnalysis['lines'][number]
export type InvoicePage = { number: number; lines: string[] }
export type DocumentType = NonNullable<PegolottiInvoiceAnalysis['documentType']>

export function matchesInvoiceLineHeader(
  line: string,
  pattern: RegExp,
  aliases: readonly string[]
): boolean {
  return (
    pattern.test(line) ||
    aliases.some((alias) => alias.normalize('NFKC').toLowerCase() === line.toLowerCase())
  )
}

export function unavailable(): PegolottiInvoiceAnalysis {
  return {
    status: 'unavailable',
    documentType: null,
    number: null,
    issuedOn: null,
    totalHtCents: null,
    totalTtcCents: null,
    lines: []
  }
}

function pageLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.normalize('NFKC').replaceAll('−', '-').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

export function readPages(text: string): InvoicePage[] {
  const parts = text.split(/^--- page ([1-9]\d{0,5}) ---[ \t]*\r?$/m)
  if (parts.length === 1) {
    return [{ number: 1, lines: pageLines(text) }]
  }
  return parts
    .slice(1)
    .flatMap((part, index) =>
      index % 2 === 0 ? [{ number: Number(part), lines: pageLines(parts[index + 2] ?? '') }] : []
    )
}

export function unique<T extends string | number>(values: (T | null)[]): T | null {
  const matches = new Set(values.filter((value) => value !== null))
  return matches.size === 1 ? [...matches][0]! : null
}

export function invoiceDate(raw: string): string | null {
  const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw)
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null
  const candidate = local
    ? `${local[3]}-${local[2]!.padStart(2, '0')}-${local[1]!.padStart(2, '0')}`
    : iso
  if (!candidate) {
    return null
  }
  const date = new Date(`${candidate}T00:00:00Z`)
  return Number.isFinite(date.valueOf()) && date.toISOString().startsWith(candidate)
    ? candidate
    : null
}

export function cents(raw: string): number | null {
  return parseEuroCents(raw.replace(/([.,]\d{2})0+(?=\s*(?:€|EUR)?$)/i, '$1'))
}

export function unitPrice(raw: string): Pick<InvoiceLine, 'unitPriceCents' | 'unitPriceDecimal'> {
  const unitPriceCents = cents(raw)
  return unitPriceCents === null && /^[+-]?\d+[.,]\d{3,6}$/.test(raw)
    ? { unitPriceCents, unitPriceDecimal: raw.replace(',', '.').replace(/^\+/, '') }
    : { unitPriceCents }
}

export function total(lines: string[], pattern: RegExp): number | null {
  return unique(
    lines.flatMap((line) => {
      const field = pattern.exec(line)?.[1]
      return field && /(?:€|\bEUR\b)/i.test(field) ? [cents(field)] : []
    })
  )
}

export function quantity(raw: string): number | null {
  const value = Number(raw.replace(',', '.'))
  return Number.isFinite(value) ? value : null
}

export function documentNumber(raw: string): string | null {
  return /^(?=[A-Z0-9._/-]*\d)[A-Z0-9][A-Z0-9._/-]{1,119}$/i.test(raw) ? raw : null
}

export function matchesSubtotal(lines: InvoiceLine[], cents: number | null): boolean {
  return (
    cents !== null &&
    lines.every((line) => line.totalCents !== null) &&
    lines.reduce((sum, line) => sum + line.totalCents!, 0) === cents
  )
}

export function finish(
  document: Omit<PegolottiInvoiceAnalysis, 'status'>,
  incomplete: boolean
): PegolottiInvoiceAnalysis {
  const { number, issuedOn, totalHtCents, totalTtcCents, lines } = document
  const hasFields = lines.every(
    (line) =>
      line.quantity !== null &&
      (line.unitPriceCents !== null || line.unitPriceDecimal !== undefined) &&
      line.totalCents !== null &&
      line.taxBasis !== null
  )
  return {
    ...document,
    status:
      !incomplete &&
      number &&
      issuedOn &&
      totalHtCents !== null &&
      totalTtcCents !== null &&
      lines.length > 0 &&
      hasFields
        ? 'complete'
        : 'partial'
  }
}
