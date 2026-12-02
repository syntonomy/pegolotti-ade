import type { PegolottiInvoiceAnalysis } from '../../shared/pegolotti'
import { normalizeSupplierGtin } from './supplier-catalogue-gtins'
import {
  cents,
  finish,
  invoiceDate,
  matchesInvoiceLineHeader,
  matchesSubtotal,
  quantity,
  unitPrice,
  unavailable,
  unique,
  type DocumentType,
  type InvoiceLine,
  type InvoicePage
} from './supplier-invoice-text'

const heading = /\b(facture|avoir)\s+(\d\/\d\(\d{3}\)\d{4}\/\d{7})(?![\d/])/i
const totalHt = /\btotal h\.t\.\s*:\s*([+-]?\d+(?: \d{3})*[.,]\d{2})$/i
const amountColumns = /\bmontant tva\s+montant t\.?t\.?c\.?$/i
const payer = /\btotal [aà] payer\b/i
const money = '([+-]?\\d+(?: \\d{3})*[.,]\\d{2})'
const taxTotals = new RegExp(`^${money}\\s+${money}\\s+${money}$`)
const taxBreakdown = new RegExp(
  `^${money}\\s+[A-Z]\\s+(?:=\\s*)?\\d+[.,]\\d{2}\\s*%\\s+${money}\\s+${money}$`,
  'i'
)

const orderColumns = /d[ée]signation.+\bprix\s+qté\s+montant\s+tva(?:\s|$)/i
const articleCode = /^\d{13,14}\s+\d{7,8}\s+/
const rowPattern =
  /^(\d{13,14})\s+(\d{7,8})\s+(.+?)\s+([+-]?\d+[.,]\d{3,6})\s+([+-]?\d+(?:[.,]\d+)?)\s+([+-]?\d+(?:[.,]\d+)?)\s+([+-]?\d+(?: \d{3})*[.,]\d{2})\s+[A-Z](?:\s+(P))?$/i

function measuredMetroLine(
  name: string,
  measured: string,
  price: string,
  count: string,
  totalCents: number | null
) {
  // The text layer omits blank cells. A priced weight uses the column normally holding the price.
  if (!/^\d+[.,]\d{3,6}$/.test(price) || !/^-?\d+$/.test(count) || !totalCents) {
    return
  }
  const measuredQuantity = Math.abs(quantity(measured) ?? 0)
  const pricePerUnit = quantity(price)
  const countQuantity = Math.abs(quantity(count) ?? 0)
  if (
    !measuredQuantity ||
    !pricePerUnit ||
    !countQuantity ||
    Math.round(measuredQuantity * pricePerUnit * 100) !== Math.abs(totalCents) ||
    Math.round(measuredQuantity * countQuantity * 100) === Math.abs(totalCents)
  ) {
    return
  }
  return {
    quantity: Math.sign(totalCents) * measuredQuantity,
    ...(/\d(?:[.,]\d+)?\s*kg(?:env)?\b/i.test(name) && { billingUnit: 'kg' }),
    ...unitPrice(price)
  }
}

function readLines(pages: InvoicePage[], headers: readonly string[]) {
  const lines: InvoiceLine[] = []
  let incomplete = false
  for (const page of pages) {
    const columns = page.lines.findIndex((line) =>
      matchesInvoiceLineHeader(line, orderColumns, headers)
    )
    if (columns === -1 || !/\bcolisage\b/i.test(page.lines[columns + 1] ?? '')) {
      continue
    }
    const hasPromotionColumn = /\btva\s+promo\b/i.test(page.lines[columns]!)
    const hasMeasuredQuantityColumn = /\bpoids\s+ou(?:\d{1,2})?\b/i.test(page.lines[columns]!)
    for (const line of page.lines.slice(columns + 2)) {
      if (totalHt.test(line) || amountColumns.test(line)) {
        break
      }
      if (!articleCode.test(line)) {
        continue
      }
      const fields = rowPattern.exec(line)
      if (!fields) {
        incomplete = true
        continue
      }
      const [, ean, code, name, unit, packaging, count, amount, promotion] = fields
      const gtin = normalizeSupplierGtin(ean!)
      const totalCents = cents(amount!)
      const measured = hasMeasuredQuantityColumn
        ? measuredMetroLine(name!, unit!, packaging!, count!, totalCents)
        : undefined
      lines.push({
        page: page.number,
        reference: code!,
        ...(gtin && { gtin }),
        name: name!.slice(0, 240),
        ...(measured ?? {
          quantity: quantity(count!),
          ...((quantity(packaging!) ?? 0) > 0 ? { printedPackQuantity: packaging! } : {}),
          ...unitPrice(unit!)
        }),
        totalCents,
        taxBasis: null,
        ...(hasPromotionColumn && { promotion: promotion !== undefined })
      })
    }
  }
  return { lines, incomplete }
}

function fiscalAmounts(match: RegExpExecArray) {
  const [ht, vat, ttc] = match.slice(1).map(cents)
  return ht == null || vat == null || ttc == null ? null : { ht, vat, ttc }
}

function readTaxEvidence(pages: InvoicePage[], totalHtCents: number | null) {
  if (totalHtCents === null) {
    return null
  }
  let totalTtcCents: number | null = null
  let coherentBreakdown = false
  for (const { lines } of pages) {
    const columns = lines.findIndex((line) => amountColumns.test(line))
    const end = lines.findIndex((line, index) => index > columns && payer.test(line))
    if (columns === -1 || end <= columns + 1) {
      continue
    }
    const summary = taxTotals.exec(lines[end - 1]!)
    if (!summary) {
      continue
    }
    const totals = fiscalAmounts(summary)
    if (
      !totals ||
      totals.ht !== totalHtCents ||
      totals.ht + totals.vat !== totals.ttc ||
      (totalTtcCents !== null && totalTtcCents !== totals.ttc)
    ) {
      return null
    }
    totalTtcCents = totals.ttc
    const details = lines.slice(columns + 1, end - 1).flatMap((line) => {
      const match = taxBreakdown.exec(line)
      return match ? [fiscalAmounts(match)] : []
    })
    if (details.length > 0) {
      if (
        details.some((detail) => !detail || detail.ht + detail.vat !== detail.ttc) ||
        details.reduce((sum, detail) => sum + detail!.ht, 0) !== totals.ht ||
        details.reduce((sum, detail) => sum + detail!.vat, 0) !== totals.vat
      ) {
        return null
      }
      coherentBreakdown = true
    }
  }
  return { totalTtcCents, coherentBreakdown }
}

export function hasUnknownMetroInvoiceColumns(
  pages: InvoicePage[],
  headers: readonly string[]
): boolean {
  return pages.some(
    ({ lines }) =>
      !lines.some((line) => matchesInvoiceLineHeader(line, orderColumns, headers)) &&
      lines.some((line) => rowPattern.test(line))
  )
}

export function readMetroInvoice(
  pages: InvoicePage[],
  headers: readonly string[] = []
): PegolottiInvoiceAnalysis {
  const source = pages.flatMap(({ lines }) => lines)
  const headings = source.flatMap((line) => {
    const match = heading.exec(line)
    return match
      ? [
          {
            documentType: (match[1]!.toLowerCase() === 'avoir'
              ? 'credit-note'
              : 'invoice') as DocumentType,
            number: match[2]!
          }
        ]
      : []
  })
  const number = unique(headings.map((item) => item.number))
  const documentType = unique(headings.map((item) => item.documentType))
  const supplier = source.some((line) => /^metro france\b/i.test(line))
  if (!supplier || !documentType || !number) {
    return unavailable()
  }
  const issuedOn = unique(
    source.map((line) =>
      invoiceDate(/\bdate facture\s*:\s*(\d{2}-\d{2}-\d{4})\b/i.exec(line)?.[1] ?? '')
    )
  )
  const totalHtCents = unique(source.map((line) => cents(totalHt.exec(line)?.[1] ?? '')))
  const fiscal = readTaxEvidence(pages, totalHtCents)
  const totalTtcCents = fiscal?.totalTtcCents ?? null
  const { lines, incomplete } = readLines(pages, headers)
  const balancedLines = matchesSubtotal(lines, totalHtCents)
  if (
    totalTtcCents !== null &&
    totalTtcCents !== totalHtCents &&
    (balancedLines || (fiscal?.coherentBreakdown && !matchesSubtotal(lines, totalTtcCents)))
  ) {
    for (const line of lines) {
      line.taxBasis = 'HT'
    }
  }
  return finish(
    { documentType, number, issuedOn, totalHtCents, totalTtcCents, lines },
    incomplete || !balancedLines
  )
}
