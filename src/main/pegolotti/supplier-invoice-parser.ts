import type { PegolottiInvoiceAnalysis, PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { readDeclarativeInvoice } from './declarative-supplier-invoice'
import { hasUnknownMetroInvoiceColumns, readMetroInvoice } from './metro-invoice-parser'
import {
  cents,
  documentNumber,
  finish,
  invoiceDate,
  matchesInvoiceLineHeader,
  matchesSubtotal,
  quantity,
  readPages,
  total,
  unitPrice,
  unavailable,
  unique,
  type DocumentType,
  type InvoiceLine,
  type InvoicePage
} from './supplier-invoice-text'

const bullaysColumns =
  /^(?:description quantité prix unitaire taxes montant|descriptiondescription quantitéquantité prix unitaireprix unitaire taxestaxes montantmontant)$/i
const bullaysRow =
  /^(.+?) ([+-]?\d+(?:[.,]\d+)?) (?:([\p{L}().' -]{1,30}) )?([+-]?\d+(?:[.,]\d+)?) (?:TVA )?\d+(?:[.,]\d+)?\s*% ([+-]?[\d .,'-]+\s*(?:€|EUR))$/iu

function bullaysLines(pages: InvoicePage[], headers: readonly string[]) {
  const lines: InvoiceLine[] = []
  let incomplete = false
  for (const page of pages) {
    const header = page.lines.findIndex((line) =>
      matchesInvoiceLineHeader(line, bullaysColumns, headers)
    )
    if (header === -1) {
      continue
    }
    for (const line of page.lines.slice(header + 1)) {
      if (
        /^(?:montant (?:hors taxes|HT)|total(?:total)?\b|conditions? de règlement|modalités? de règlement|communication de paiement|page \d)/i.test(
          line
        )
      ) {
        break
      }
      const row = bullaysRow.exec(line)
      if (!row) {
        incomplete ||= /€|\bEUR\b|[.,]\d+\s*%/.test(line)
        continue
      }
      const [, label, count, unit, price, amount] = row
      const product = /^\[([A-Z0-9._/-]+)\]\s+(.+)$/i.exec(label!)
      lines.push({
        page: page.number,
        reference: product?.[1] ?? null,
        name: (product?.[2] ?? label!).slice(0, 240),
        quantity: quantity(count!),
        ...(unit?.trim() ? { billingUnit: unit.trim() } : {}),
        ...unitPrice(price!),
        totalCents: cents(amount!),
        taxBasis: null
      })
    }
  }
  return { lines, incomplete }
}

function normalizedIssuer(value: string): string {
  return value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
}

function readBullays(
  pages: InvoicePage[],
  headers: readonly string[],
  invoiceIssuer?: string
): PegolottiInvoiceAnalysis {
  const source = pages.flatMap((page) => page.lines)
  const documentHeading =
    /^(facture(?: client)?|avoir)\s+(?:(?:n[°ºo]|numéro)\s*:?\s*)?([A-Z0-9._/-]+)$/i
  const headings = source.flatMap((line) => {
    const match = documentHeading.exec(line)
    const number = match && documentNumber(match[2]!)
    return match && number
      ? [
          {
            documentType: (match[1]!.toLowerCase() === 'avoir'
              ? 'credit-note'
              : 'invoice') as DocumentType,
            number
          }
        ]
      : []
  })
  const number = unique(headings.map((heading) => heading.number))
  const documentType = unique(headings.map((heading) => heading.documentType))
  const issuer = invoiceIssuer && normalizedIssuer(invoiceIssuer)
  const recognizedIssuer = issuer
    ? source.some((line) => normalizedIssuer(line).includes(issuer))
    : source.some((line) => /\bbullays\b|\bbullay['’]s\b/i.test(line))
  if (!recognizedIssuer || !documentType || !number) {
    return unavailable()
  }
  const issuedOn = unique(
    source.map((line, index) => {
      const date =
        /^(?:date de facturation|date de la facture|date de l['’]avoir)(?:\s*:\s*(?:date de la facture\s*:\s*)?(.*))?$/i.exec(
          line
        )
      return date ? invoiceDate(date[1] || source[index + 1] || '') : null
    })
  )
  const totalHtCents = total(
    source,
    /^(?:montant hors taxes|montant HT(?:montant HT)?|total HT)\s*:?\s+(.+)$/i
  )
  const explicitTtc = total(source, /^total TTC\s*:?\s+(.+)$/i)
  const totalTtcCents =
    explicitTtc ??
    (totalHtCents !== null && source.some((line) => /^TVA\s+\d+(?:[.,]\d+)?\s*%/i.test(line))
      ? total(source, /^total(?:total)?\s*:?\s+(.+)$/i)
      : null)
  const { lines, incomplete } = bullaysLines(pages, headers)
  // The tax column is independent of the amount. A reconciled subtotal identifies the line basis.
  if (
    !incomplete &&
    totalTtcCents !== null &&
    totalHtCents !== totalTtcCents &&
    matchesSubtotal(lines, totalHtCents)
  ) {
    for (const line of lines) {
      line.taxBasis = 'HT'
    }
  }
  return finish({ documentType, number, issuedOn, totalHtCents, totalTtcCents, lines }, incomplete)
}

const halalColumns = /^d[ée]signation\s*\/.*\bprix\b.*\bHT\s+total HT$/i
const halalRow = /^([+-]?\d+(?:[.,]\d+)?)\s+([+-]?[\d .,]+\s+EUR)\s+([+-]?[\d .,]+\s+EUR)$/i
const halalOrderReference =
  /^(?:r[ée]f[ée]rence|num[ée]ro)\s+(?:de\s+(?:la\s+)?)?commande\s*:\s*(.*)$/i

function readHalalOrderReference(lines: string[]): string | null {
  const declared = lines.flatMap((line) => {
    const value = halalOrderReference.exec(line)?.[1]
    return value === undefined ? [] : [value.trim().toUpperCase()]
  })
  return declared.every((value) => /^[A-Z0-9][A-Z0-9._/-]{1,119}$/.test(value))
    ? unique(declared)
    : null
}

function halalLines(pages: InvoicePage[], headers: readonly string[]) {
  const lines: InvoiceLine[] = []
  let incomplete = false
  for (const page of pages) {
    const header = page.lines.findIndex((line) =>
      matchesInvoiceLineHeader(line, halalColumns, headers)
    )
    if (header === -1) {
      continue
    }
    let product: { reference: string; name: string; billingUnit?: string } | undefined
    for (const line of page.lines.slice(header + 1)) {
      if (/^(?:marchandises|frais de livraison|autres frais|total) (?:HT|TTC)\s*:/i.test(line)) {
        break
      }
      const billingUnit = /^unit[ée] factur[ée]e\s*:\s*(.{1,60})$/iu.exec(line)?.[1]
      if (billingUnit && product) {
        product.billingUnit = billingUnit
        continue
      }
      const row = halalRow.exec(line)
      if (row) {
        if (product) {
          lines.push({
            page: page.number,
            ...product,
            quantity: quantity(row[1]!),
            unitPriceCents: cents(row[2]!),
            totalCents: cents(row[3]!),
            taxBasis: 'HT'
          })
        } else {
          incomplete = true
        }
        product = undefined
        continue
      }
      const label = /^([A-Z][A-Z0-9./_-]*\d[A-Z0-9./_-]*)\s+(.+)$/i.exec(line)
      if (label) {
        incomplete ||= product !== undefined
        product = { reference: label[1]!.slice(0, 120), name: label[2]!.slice(0, 240) }
      }
    }
    incomplete ||= product !== undefined
  }
  return { lines, incomplete }
}

function readHalalFoodService(
  pages: InvoicePage[],
  headers: readonly string[]
): PegolottiInvoiceAnalysis {
  const source = pages.flatMap((page) => page.lines)
  const heading = /^(facture|avoir) fournisseur$/i
  const documentType = unique(
    source.flatMap((line) => {
      const match = heading.exec(line)
      return match
        ? [match[1]!.toLowerCase() === 'avoir' ? ('credit-note' as const) : ('invoice' as const)]
        : []
    })
  )
  const supplier = source.some((line) => /^fournisseur\s*:\s*halal food\s*service$/i.test(line))
  const number = unique(
    source.map((line) => documentNumber(/^num[ée]ro\s*:\s*(.+)$/i.exec(line)?.[1] ?? ''))
  )
  if (!supplier || !documentType || !number) {
    return unavailable()
  }
  const issuedOn = unique(
    source.map((line) => invoiceDate(/^date\s*:\s*(.+)$/i.exec(line)?.[1] ?? ''))
  )
  const totalHtCents = total(source, /^total HT\s*:\s*(.+)$/i)
  const totalTtcCents = total(source, /^total TTC\s*:\s*(.+)$/i)
  const { lines, incomplete } = halalLines(pages, headers)
  const merchandise = total(source, /^marchandises HT\s*:\s*(.+)$/i)
  const orderReference = readHalalOrderReference(source)
  return finish(
    {
      documentType,
      number,
      issuedOn,
      totalHtCents,
      totalTtcCents,
      lines,
      ...(orderReference ? { orderReference } : {})
    },
    incomplete || !matchesSubtotal(lines, merchandise)
  )
}

const invoiceReaders: Partial<
  Record<
    PegolottiLiveSupplierId,
    (pages: InvoicePage[], headers: readonly string[]) => PegolottiInvoiceAnalysis
  >
> = {
  bullays: readBullays,
  'halal-food-service': readHalalFoodService,
  metro: readMetroInvoice
}

export function readOdooSupplierInvoice(
  invoiceIssuer: string,
  text: string
): PegolottiInvoiceAnalysis {
  return readBullays(readPages(text), [], invoiceIssuer)
}

export function parseSupplierInvoice(
  supplierId: PegolottiLiveSupplierId,
  text: string,
  headers: readonly string[] = []
): PegolottiInvoiceAnalysis {
  const pages = readPages(text)
  const dedicated = invoiceReaders[supplierId]
  if (dedicated) {
    return dedicated(pages, headers)
  }
  const declarative = readDeclarativeInvoice(pages)
  // A connector created by an agent keeps the reader of the issuer printed on its invoices.
  return declarative.status === 'unavailable' ? readHalalFoodService(pages, headers) : declarative
}

export function hasUnknownInvoiceColumns(
  supplierId: PegolottiLiveSupplierId,
  text: string,
  analysis: PegolottiInvoiceAnalysis,
  headers: readonly string[]
): boolean {
  if (
    !analysis.number ||
    !analysis.documentType ||
    !analysis.totalHtCents ||
    analysis.lines.length
  ) {
    return false
  }
  const pages = readPages(text)
  if (supplierId === 'metro') {
    return hasUnknownMetroInvoiceColumns(pages, headers)
  }
  if (supplierId !== 'bullays' && supplierId !== 'halal-food-service') {
    return false
  }
  const [columns, row] =
    supplierId === 'bullays' ? [bullaysColumns, bullaysRow] : [halalColumns, halalRow]
  return pages.some(
    ({ lines }) =>
      !lines.some((line) => matchesInvoiceLineHeader(line, columns, headers)) &&
      lines.some((line) => row.test(line))
  )
}
