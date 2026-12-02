import type { PegolottiInvoiceAnalysis } from '../../shared/pegolotti'
import {
  cents,
  documentNumber,
  finish,
  invoiceDate,
  matchesSubtotal,
  quantity,
  total,
  unavailable,
  unique,
  unitPrice,
  type DocumentType,
  type InvoiceLine,
  type InvoicePage
} from './supplier-invoice-text'

const invoiceHeading = /^(facture|avoir)\s+([A-Z0-9._/-]+)$/i
const columns =
  /^r[ée]f[ée]rence\s*\|\s*d[ée]signation\s*\|\s*quantit[ée]\s*\|\s*prix unitaire HT\s*\|\s*total HT$/iu
const quantityCell = /^[+-]?\d+(?:[.,]\d+)?$/

export function readDeclarativeInvoice(pages: InvoicePage[]): PegolottiInvoiceAnalysis {
  const source = pages.flatMap(({ lines }) => lines)
  const headings = source.flatMap((line) => {
    const heading = invoiceHeading.exec(line)
    const number = heading && documentNumber(heading[2]!)
    return heading && number
      ? [
          {
            number,
            type: (heading[1]!.toLowerCase() === 'avoir'
              ? 'credit-note'
              : 'invoice') as DocumentType
          }
        ]
      : []
  })
  const number = unique(headings.map((heading) => heading.number))
  const documentType = unique(headings.map((heading) => heading.type))
  if (!number || !documentType) {
    return unavailable()
  }
  const issuedOn = unique(
    source.map((line) => invoiceDate(/^date\s*:\s*(.+)$/i.exec(line)?.[1] ?? ''))
  )
  const totalHtCents = total(source, /^total HT\s*:\s*(.+)$/i)
  const totalTtcCents = total(source, /^total TTC\s*:\s*(.+)$/i)
  const lines: InvoiceLine[] = []
  let incomplete = false
  for (const page of pages) {
    const header = page.lines.findIndex((line) => columns.test(line))
    if (header === -1) {
      continue
    }
    for (const row of page.lines.slice(header + 1)) {
      if (/^(?:total|TVA|page)\b/i.test(row)) {
        break
      }
      const [reference, name, count, price, amount, spare] = row
        .split('|')
        .map((cell) => cell.trim())
      if (
        !reference ||
        !name ||
        !count ||
        !price ||
        !amount ||
        spare !== undefined ||
        !quantityCell.test(count) ||
        reference.length > 120 ||
        name.length > 240
      ) {
        incomplete = true
        continue
      }
      lines.push({
        page: page.number,
        reference,
        name,
        quantity: quantity(count),
        ...unitPrice(price),
        totalCents: cents(amount),
        taxBasis: 'HT'
      })
    }
  }
  return finish(
    { documentType, number, issuedOn, totalHtCents, totalTtcCents, lines },
    incomplete || !matchesSubtotal(lines, totalHtCents)
  )
}
