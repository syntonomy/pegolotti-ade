import type { Element, Root } from 'hast'
import type { SupplierOrder } from './supplier-adapter'
import {
  prestaShopDocumentLink,
  prestaShopHistoryPage,
  prestaShopPublishedInvoiceLink
} from './prestashop-document-routes'
import { readPrestaShopPageData } from './prestashop-page-data'
import { attribute, elements, hasClass, parseEuroCents, textContent } from './supplier-html'

export type PrestaShopOrderSummary = {
  orderId: string
  detail: URL
  invoice?: URL
  order: SupplierOrder
}

function directReadLink(anchor: Element, source: URL) {
  const href = attribute(anchor, 'href')
  const method = attribute(anchor, 'data-method') ?? attribute(anchor, 'data-turbo-method')
  return href && (!method || method.toLowerCase() === 'get') && !attribute(anchor, 'onclick')
    ? prestaShopDocumentLink(href, source)
    : null
}

export function prestaShopOrderInvoiceLink(
  root: Root,
  source: URL,
  orderId: string
): URL | undefined {
  const links = elements(root, (node) => node.tagName === 'a').flatMap((anchor) => {
    const link = directReadLink(anchor, source)
    return link?.kind === 'invoice' && link.orderId === orderId ? [link.url.href] : []
  })
  const unique = [...new Set(links)]
  if (unique.length) {
    return unique.length === 1 ? new URL(unique[0]!) : undefined
  }
  const urls = readPrestaShopPageData(root)?.urls
  const pages = urls && typeof urls === 'object' && 'pages' in urls ? urls.pages : undefined
  const invoice =
    pages && typeof pages === 'object' && 'pdf_invoice' in pages ? pages.pdf_invoice : undefined
  return typeof invoice === 'string'
    ? (prestaShopPublishedInvoiceLink(invoice, source, orderId) ?? undefined)
    : undefined
}

function children(element: Element, ...tags: string[]): Element[] {
  return element.children.filter(
    (node): node is Element => node.type === 'element' && tags.includes(node.tagName)
  )
}

function headerCells(table: Element): Element[] {
  const [head] = children(table, 'thead')
  const [row] = head ? children(head, 'tr') : []
  return row ? children(row, 'th', 'td') : []
}

function bodyRows(table: Element): Element[] {
  return children(table, 'tr', 'tbody').flatMap((node) =>
    node.tagName === 'tbody' ? children(node, 'tr') : [node]
  )
}

function normalize(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

function limitedText(value: string, limit = 120): string | null {
  const trimmed = value.trim()
  return trimmed && trimmed !== '-' && trimmed !== '–' ? trimmed.slice(0, limit) : null
}

function orderedDate(value: string): string | null {
  const fields = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value)
  if (!fields) {
    return null
  }
  const [, day, month, year] = fields
  const iso = `${year}-${month!.padStart(2, '0')}-${day!.padStart(2, '0')}`
  const date = new Date(iso)
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === iso ? iso : null
}

function amount(value: string): number | null {
  if (!/(?:€|\bEUR\b)/i.test(value)) {
    return null
  }
  return parseEuroCents(value.replace(/\s*\(?\b(?:HT|TTC)\b\)?\s*$/i, ''))
}

export function parsePrestaShopHistory(
  root: Root,
  source: URL,
  historyPath: string
): {
  recognized: boolean
  orders: PrestaShopOrderSummary[]
  nextPath: string | null
  incomplete: boolean
} {
  const [body] = elements(
    root,
    (node) => node.tagName === 'body' && attribute(node, 'id') === 'history'
  )
  const [content] = body ? elements(body, (node) => attribute(node, 'id') === 'content') : []
  if (!content || prestaShopHistoryPage(source, historyPath) === null) {
    return { recognized: false, orders: [], nextPath: null, incomplete: true }
  }
  const orders = new Map<string, PrestaShopOrderSummary>()
  let incomplete = false
  for (const table of elements(content, (node) => node.tagName === 'table')) {
    const headers = headerCells(table).map((column) => normalize(textContent(column)))
    const referenceIndex = headers.indexOf('reference de commande')
    const dateIndex = headers.indexOf('date')
    const totalIndex = headers.indexOf('prix total')
    const statusIndex = headers.indexOf('etat')
    if ([referenceIndex, dateIndex, totalIndex, statusIndex].some((index) => index < 0)) {
      continue
    }
    for (const row of bodyRows(table)) {
      const columns = children(row, 'td', 'th').map(textContent)
      const reference = limitedText(columns[referenceIndex] ?? '')
      const details = new Map(
        elements(row, (node) => node.tagName === 'a').flatMap((anchor) => {
          const link = directReadLink(anchor, source)
          return link?.kind === 'order' ? [[link.orderId, link] as const] : []
        })
      )
      if (!reference || details.size !== 1) {
        incomplete = true
        continue
      }
      const detail = [...details.values()][0]!
      if (orders.has(detail.orderId)) {
        continue
      }
      orders.set(detail.orderId, {
        orderId: detail.orderId,
        detail: detail.url,
        invoice: prestaShopOrderInvoiceLink(
          { type: 'root', children: [row] },
          source,
          detail.orderId
        ),
        order: {
          id: `prestashop-order-${detail.orderId}`,
          reference,
          orderedOn: orderedDate(columns[dateIndex] ?? ''),
          status: limitedText(columns[statusIndex] ?? ''),
          totalCents: amount(columns[totalIndex] ?? ''),
          currency: 'EUR',
          source: 'portal',
          sourceUrl: detail.url.href,
          lines: [],
          detailsStatus: 'unavailable'
        }
      })
    }
  }
  const empty = elements(content, (node) => node.tagName === 'p').some((node) =>
    /(?:aucune commande|pas encore (?:passé|effectué) de commande)/i.test(textContent(node))
  )
  const nextPage = (prestaShopHistoryPage(source, historyPath) ?? 1) + 1
  const nextLinks = elements(
    content,
    (node) =>
      node.tagName === 'a' &&
      attribute(node, 'aria-disabled') !== 'true' &&
      !hasClass(node, 'disabled') &&
      (attribute(node, 'rel') === 'next' || hasClass(node, 'next'))
  )
  const expected = new URL(historyPath, source)
  expected.searchParams.set('page', String(nextPage))
  const invalidNext = nextLinks.some((link) => {
    const page = URL.parse(attribute(link, 'href') ?? '', source)
    const method = attribute(link, 'data-method') ?? attribute(link, 'data-turbo-method')
    return (
      (method && method.toLowerCase() !== 'get') ||
      attribute(link, 'onclick') ||
      page?.href !== expected.href
    )
  })
  return {
    recognized: orders.size > 0 || empty,
    orders: [...orders.values()],
    nextPath: !invalidNext && nextLinks.length ? expected.href : null,
    incomplete: incomplete || invalidNext
  }
}

function taxBasis(value: string): 'HT' | 'TTC' | null {
  const tax = /\b(HT|TTC)\b/i.exec(value)?.[1]?.toUpperCase()
  return tax === 'HT' || tax === 'TTC' ? tax : null
}

function productLine(
  product: Element,
  quantityText: string,
  unitText: string,
  totalText: string,
  unitHeader: string,
  totalHeader: string
): SupplierOrder['lines'][number] | null {
  const display = textContent(product)
  const parts = /référence\s*:\s*(.+)$/i.exec(display)
  const title = elements(product, (node) => node.tagName === 'strong' || node.tagName === 'a')
    .map(textContent)
    .find((text) => text && !/\breference\s*(?::|$)/.test(normalize(text)))
  const name = limitedText(title ?? (parts ? display.slice(0, parts.index) : display), 240)
  if (!name) {
    return null
  }
  const quantity = /^\d+(?:[.,]\d+)?$/.test(quantityText)
    ? Number(quantityText.replace(',', '.'))
    : Number.NaN
  const bases = new Set(
    [unitText, totalText, unitHeader, totalHeader].map(taxBasis).filter((basis) => basis !== null)
  )
  return {
    name,
    reference: limitedText(parts?.[1] ?? ''),
    quantity: Number.isFinite(quantity) && quantity >= 0 ? quantity : null,
    unitPriceCents: amount(unitText),
    totalCents: amount(totalText),
    taxBasis: bases.size === 1 ? [...bases][0]! : null
  }
}

export function parsePrestaShopOrder(root: Root, summary: PrestaShopOrderSummary): SupplierOrder {
  const [detail] = elements(
    root,
    (node) => node.tagName === 'body' && attribute(node, 'id') === 'order-detail'
  )
  if (!detail) {
    return summary.order
  }
  const [content] = elements(detail, (node) => attribute(node, 'id') === 'content')
  if (!content) {
    return summary.order
  }
  const [table, other] = elements(
    content,
    (node) => node.tagName === 'table' && attribute(node, 'id') === 'order-products'
  )
  if (!table || other) {
    return summary.order
  }
  const headers = headerCells(table).map(textContent)
  const labels = headers.map((header) =>
    normalize(header).replace(/\s*\(?\b(?:ht|ttc)\b\)?\s*$/, '')
  )
  const productIndex = labels.indexOf('produit')
  const quantityIndex = labels.indexOf('quantite')
  const unitIndex = labels.indexOf('prix unitaire')
  const totalIndex = labels.indexOf('prix total')
  if ([productIndex, quantityIndex, unitIndex, totalIndex].some((index) => index < 0)) {
    return summary.order
  }
  const rows = bodyRows(table)
  const lines = rows.flatMap((row) => {
    const cells = children(row, 'td')
    const product = cells[productIndex]
    const line =
      product &&
      productLine(
        product,
        cells[quantityIndex] ? textContent(cells[quantityIndex]!) : '',
        cells[unitIndex] ? textContent(cells[unitIndex]!) : '',
        cells[totalIndex] ? textContent(cells[totalIndex]!) : '',
        headers[unitIndex]!,
        headers[totalIndex]!
      )
    return line ? [line] : []
  })
  return lines.length > 0 && lines.length === rows.length
    ? { ...summary.order, lines, detailsStatus: 'available' }
    : summary.order
}
