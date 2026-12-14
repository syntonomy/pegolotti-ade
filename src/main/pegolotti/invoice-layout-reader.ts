import type { PegolottiInvoiceAnalysis } from '../../shared/pegolotti'
import {
  pegolottiInvoiceLabelRoles,
  type PegolottiInvoiceLayout,
  type PegolottiInvoiceLayoutRole
} from '../../shared/pegolotti-connector-invoice-layout'
import { normalizeSupplierGtin } from './supplier-product-gtins'
import {
  cents,
  documentNumber,
  finish,
  invoiceDate,
  matchesSubtotal,
  quantity,
  readPages,
  total,
  unavailable,
  unique,
  unitPrice,
  type DocumentType,
  type InvoiceLine,
  type InvoicePage
} from './supplier-invoice-text'

type Cells = Partial<Record<PegolottiInvoiceLayoutRole, string>>
type Matcher = (line: string) => Cells | null

const fold = (value: string) =>
  value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[’‘`]/gu, "'")
    .toLowerCase()
const key = (value: string) => fold(value).replace(/[^\p{L}\p{N}]/gu, '')
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
const currency = String.raw`(?:\s?(?:€|EUR))?`
const amount = String.raw`[+-]?\d{1,3}(?: \d{3})+(?:[.,]\d{1,6})?\s?(?:€|EUR)|[+-]?\d+(?:[.,']\d+)*${currency}`
const number = String.raw`[+-]?\d+(?:[.,]\d+)?`
const fragments: Record<PegolottiInvoiceLayoutRole, string> = {
  reference: String.raw`(?=\S*\d)[\p{L}\p{N}][\p{L}\p{N}._/-]{0,119}`,
  name: '.{1,240}',
  quantity: number,
  billingUnit: String.raw`\p{L}[\p{L}().'’-]*(?: [\p{L}().'’-]+){0,3}`,
  unitPrice: amount,
  total: amount,
  vatRate: String.raw`(?:\p{L}{1,10} )?${number}\s?%`,
  gtin: String.raw`\d{8,14}`,
  printedPackQuantity: number,
  ignore: String.raw`\S+`
}
const looksLikeAmounts = /€|\bEUR\b|[.,]\d+\s*%|\d[.,]\d{2}\D+\d[.,]\d{2}/i

function labelPattern(labels: readonly string[], tail: string): RegExp {
  const alternatives = labels
    .map((label) =>
      fold(label)
        .trim()
        .split(/\s+/u)
        .map(escape)
        .join(String.raw`\s*`)
    )
    .toSorted((a, b) => b.length - a.length)
  return new RegExp(`^(?:${alternatives.join('|')})(?![\\p{L}\\p{N}])${tail}`, 'u')
}

/** Returns the original text printed after a label matched without case, accents or spacing. */
function afterLabel(line: string, pattern: RegExp): string | null {
  let folded = ''
  const origin: number[] = []
  for (let index = 0; index < line.length; index += 1) {
    const part = fold(line[index]!)
    origin.push(...Array.from({ length: part.length }, () => index))
    folded += part
  }
  origin.push(line.length)
  const match = pattern.exec(folded)
  return match ? line.slice(origin[match[0].length]).trim() : null
}

function roleMatcher(roles: readonly PegolottiInvoiceLayoutRole[]): Matcher {
  const whole = new RegExp(
    `^${roles
      .map((role, index) =>
        role === 'billingUnit'
          ? `(?:\\s+(${fragments[role]}))?`
          : `${index ? '\\s+' : ''}(${fragments[role]})`
      )
      .join('')}$`,
    'iu'
  )
  const cell = Object.fromEntries(
    roles.map((role) => [role, new RegExp(`^(?:${fragments[role]})$`, 'iu')])
  )
  return (line) => {
    const values = line.includes('|')
      ? line.split('|').map((value) => value.trim())
      : whole.exec(line.slice(0, 600))?.slice(1)
    if (
      values?.length !== roles.length ||
      (line.includes('|') &&
        values.some((value, index) => {
          const role = roles[index]!
          return value ? !cell[role]!.test(value) : role !== 'billingUnit'
        }))
    ) {
      return null
    }
    return Object.fromEntries(roles.map((role, index) => [role, values[index]?.trim()]))
  }
}

function readLine(cells: Cells, page: number, taxBasis: InvoiceLine['taxBasis']): InvoiceLine {
  let reference = cells.reference ?? null
  let name = cells.name ?? reference ?? ''
  const bracketed = !cells.reference && /^\[([^\]\s]{1,120})\]\s+(.+)$/u.exec(name)
  if (bracketed) {
    reference = bracketed[1]!
    name = bracketed[2]!
  }
  const count = quantity(cells.quantity ?? '')
  const gtin = cells.gtin && normalizeSupplierGtin(cells.gtin)
  return {
    page,
    reference: reference?.slice(0, 120) ?? null,
    ...(gtin && { gtin }),
    name: name.slice(0, 240),
    quantity: count,
    ...(cells.billingUnit && { billingUnit: cells.billingUnit.slice(0, 60) }),
    ...(cells.printedPackQuantity &&
      (quantity(cells.printedPackQuantity) ?? 0) > 0 && {
        printedPackQuantity: cells.printedPackQuantity
      }),
    ...unitPrice((cells.unitPrice ?? '').replace(/\s?(?:€|EUR)$/iu, '')),
    totalCents: cents(cells.total ?? ''),
    taxBasis
  }
}

function readTable(layout: PegolottiInvoiceLayout, pages: InvoicePage[], aliases: string[]) {
  const { columns, rowShape, header, billingUnitLabel, end, taxBasis } = layout.lines
  const headers = new Set([
    key(header.join('')),
    header.map((cell) => key(cell).repeat(2)).join(''),
    ...aliases.map(key)
  ])
  const stop = labelPattern(
    [...end, ...layout.totals.ht, ...layout.totals.ttc, ...(layout.totals.merchandise ?? [])],
    ''
  )
  const billing = billingUnitLabel && labelPattern(billingUnitLabel, String.raw`\s*:?\s*`)
  const split = rowShape === 'label-then-amounts'
  const labelCount = columns.findIndex((role) => !pegolottiInvoiceLabelRoles.includes(role))
  const readLabel = roleMatcher(columns.slice(0, labelCount))
  const readRow = roleMatcher(split ? columns.slice(labelCount) : columns)
  const basis = taxBasis === 'proved-by-subtotal' ? null : taxBasis
  const lines: InvoiceLine[] = []
  let incomplete = false
  for (const page of pages) {
    const start = page.lines.findIndex((line) => headers.has(key(line)))
    if (start === -1) {
      continue
    }
    let pending: Cells | undefined
    for (const line of page.lines.slice(start + 1)) {
      if (stop.test(fold(line))) {
        break
      }
      const unit = billing && afterLabel(line, billing)
      const last = split ? pending : lines.at(-1)
      if (unit && last) {
        last.billingUnit = unit.slice(0, 60)
        continue
      }
      const row = readRow(line)
      if (row) {
        if (split && !pending) {
          incomplete = true
        } else {
          lines.push(readLine({ ...pending, ...row }, page.number, basis))
        }
        pending = undefined
        continue
      }
      const label = split && readLabel(line)
      if (label) {
        incomplete ||= pending !== undefined
        pending = label
        continue
      }
      incomplete ||= line.includes('|') || looksLikeAmounts.test(line)
    }
    incomplete ||= pending !== undefined
  }
  return { lines, incomplete }
}

export function readInvoiceLayout(
  layout: PegolottiInvoiceLayout,
  text: string,
  aliases: readonly string[] = []
): PegolottiInvoiceAnalysis {
  const pages = readPages(text)
  const source = pages.flatMap((page) => page.lines)
  const issuer = key(layout.issuer)
  if (!source.some((line) => key(line).includes(issuer))) {
    return unavailable()
  }
  const { invoice, creditNote = [] } = layout.headings
  const kinds = new Map<string, DocumentType>([
    ...creditNote.map((label) => [key(label), 'credit-note'] as const),
    ...invoice.map((label) => [key(label), 'invoice'] as const)
  ])
  const headings = labelPattern(
    [...invoice, ...creditNote],
    String.raw`(?:\s*(?:n[°ºo]\.?|no\.|numero|number|#))?\s*:?\s*`
  )
  const numberLabel = layout.numberLabel && labelPattern(layout.numberLabel, String.raw`\s*:?\s*`)
  const typed = source.flatMap((line): { type: DocumentType; number: string | null }[] => {
    const exact = kinds.get(key(line))
    if (numberLabel) {
      return exact ? [{ type: exact, number: null }] : []
    }
    const value = afterLabel(line, headings)
    const heading = value && line.slice(0, line.length - value.length)
    const number = value && documentNumber(value)
    const type =
      heading &&
      [...kinds]
        .toSorted(([a], [b]) => b.length - a.length)
        .find(([label]) => key(heading).startsWith(label))?.[1]
    return number && type ? [{ type, number }] : []
  })
  const documentType = unique(typed.map(({ type }) => type))
  const number = numberLabel
    ? unique(source.map((line) => documentNumber(afterLabel(line, numberLabel) ?? '')))
    : unique(typed.map((heading) => heading.number))
  if (!documentType || !number) {
    return unavailable()
  }
  const date = labelPattern(layout.dateLabel, String.raw`\s*:?\s*`)
  const issuedOn = unique(
    source.map((line, index) => {
      const value = afterLabel(line, date)
      return value === null ? null : invoiceDate(value || source[index + 1] || '')
    })
  )
  const folded = source.map(fold)
  const amountAfter = (labels?: string[]) =>
    labels ? total(folded, labelPattern(labels, String.raw`\s*:?\s*([+-]?\d.*)$`)) : null
  const totalHtCents = amountAfter(layout.totals.ht)
  const totalTtcCents = amountAfter(layout.totals.ttc)
  const merchandise = amountAfter(layout.totals.merchandise)
  const { lines, incomplete } = readTable(layout, pages, [...aliases])
  const subtotal = layout.totals.merchandise
    ? merchandise
    : layout.lines.taxBasis === 'TTC'
      ? totalTtcCents
      : totalHtCents
  const proved = !incomplete && matchesSubtotal(lines, subtotal)
  if (layout.lines.taxBasis === 'proved-by-subtotal' && proved && totalHtCents !== totalTtcCents) {
    for (const line of lines) {
      line.taxBasis = 'HT'
    }
  }
  const orderReference = orderReferenceOf(layout, source)
  return finish(
    {
      documentType,
      number,
      issuedOn,
      totalHtCents,
      totalTtcCents,
      lines,
      ...(orderReference && { orderReference })
    },
    incomplete || (layout.lines.taxBasis !== 'proved-by-subtotal' && !proved)
  )
}

function orderReferenceOf(layout: PegolottiInvoiceLayout, source: string[]): string | null {
  if (!layout.orderReferenceLabel) {
    return null
  }
  const pattern = labelPattern(layout.orderReferenceLabel, String.raw`\s*:?\s*`)
  const declared = source.flatMap((line) => {
    const value = afterLabel(line, pattern)
    return value === null ? [] : [value.toUpperCase()]
  })
  return declared.every((value) => /^[A-Z0-9][A-Z0-9._/-]{1,119}$/u.test(value))
    ? unique(declared)
    : null
}
