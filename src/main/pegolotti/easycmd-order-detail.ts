import type { Element, Root } from 'hast'
import type { PegolottiOrderLine } from '../../shared/pegolotti'
import { unitPriceFromLineTotal } from './supplier-document-price-evidence'
import { sameSupplierOrigin } from './supplier-portal-origin'
import { attribute, elements, hasClass, parseEuroCents, textContent } from './supplier-html'

const detailPath = '/Home/_DetailCommande'

export function isEasyCmdOrderDetail(url: URL): boolean {
  return (
    url.pathname === detailPath &&
    !url.hash &&
    url.searchParams.size === 1 &&
    /^[1-9]\d{0,15}$/.test(url.searchParams.get('idCommande') ?? '')
  )
}

export function* observedEasyCmdOrderDetails(
  row: Element | Root,
  page: URL
): IterableIterator<URL> {
  const links = elements(row, (node) => node.tagName === 'a' && hasClass(node, 'detail'))
  for (const link of links) {
    const href = attribute(link, 'data-url')
    const candidate = href && URL.parse(href, page)
    const target = candidate && sameSupplierOrigin(candidate.href, page.origin)
    if (target) {
      target.searchParams.delete('clientNom')
      if (isEasyCmdOrderDetail(target)) {
        yield target
      }
    }
  }
}

export function observedEasyCmdOrderDetail(row: Element | Root, page: URL): URL | undefined {
  return observedEasyCmdOrderDetails(row, page).next().value
}

export function easyCmdTableRows(table: Element): Element[] {
  return table.children.flatMap((section) =>
    section.type === 'element' && ['thead', 'tbody', 'tfoot'].includes(section.tagName)
      ? section.children.filter(
          (node): node is Element => node.type === 'element' && node.tagName === 'tr'
        )
      : []
  )
}

function cells(row: Element, tagName: 'td' | 'th'): Element[] {
  return row.children.filter(
    (node): node is Element => node.type === 'element' && node.tagName === tagName
  )
}

function normalizeHeader(cell: Element): string {
  return textContent(cell)
    .normalize('NFD')
    .replace(/\p{M}|\.|€/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

function readQuantity(value: string): number | null {
  const normalized = value.replace(/\s/g, '').replace(',', '.')
  const number = Number(normalized)
  return /^\d+(?:\.\d+)?$/.test(normalized) && Number.isFinite(number) ? number : null
}

function orderTableLines(table: Element): PegolottiOrderLine[] | null {
  const rows = easyCmdTableRows(table)
  const header = rows.find((row) => cells(row, 'th').length > 0)
  if (!header) {
    return null
  }
  const columns = cells(header, 'th').map(normalizeHeader)
  const article = columns.findIndex((column) =>
    /^(article|designation|libelle|produit)$/.test(column)
  )
  const quantity = columns.findIndex((column) => /^(quantite|qte)( commandee)?$/.test(column))
  const total = columns.findIndex((column) => /^(total|montant) ht$/.test(column))
  if (article === -1 || quantity === -1 || total === -1) {
    return null
  }
  const reference = columns.findIndex((column) =>
    /^(reference|code)( article| produit)?$/.test(column)
  )
  const unitPrice = columns.findIndex((column) => /^(pu|prix|prix unitaire) ht$/.test(column))
  const lines: PegolottiOrderLine[] = []
  for (const row of rows.slice(rows.indexOf(header) + 1)) {
    const values = cells(row, 'td')
    if (values.length !== columns.length) {
      continue
    }
    const name = textContent(values[article]!)
    const count = readQuantity(textContent(values[quantity]!))
    const amount = parseEuroCents(textContent(values[total]!))
    if (!name || name.length > 240 || count === null) {
      return null
    }
    const ref = reference === -1 ? null : textContent(values[reference]!)
    const unit = unitPrice === -1 ? null : parseEuroCents(textContent(values[unitPrice]!))
    lines.push({
      name,
      reference: ref && ref.length <= 120 ? ref : null,
      quantity: count,
      ...((unit === null && unitPriceFromLineTotal(amount, count)) || { unitPriceCents: unit }),
      totalCents: amount,
      taxBasis: 'HT'
    })
  }
  return lines.length ? lines : null
}

export function readEasyCmdOrderLines(document: Root): PegolottiOrderLine[] | null {
  const matching = elements(document, (node) => node.tagName === 'table')
    .map(orderTableLines)
    .filter((lines) => lines !== null)
  return matching.length === 1 ? matching[0]! : null
}
