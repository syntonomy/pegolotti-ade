import {
  attribute,
  elements,
  hasClass,
  parseEuroCents,
  parseHtml,
  textContent,
  type OdooWebsitePortal
} from './odoo-html'
import { elementDate, isUSDate } from './odoo-invoice-date'
import {
  observedOdooInvoiceUrl,
  odooInvoiceDetailId,
  odooInvoicePageLink
} from './odoo-invoice-url'

const htmlLimit = 2 * 1024 * 1024

type HtmlElement = ReturnType<typeof elements>[number]

export type OdooInvoiceRow = {
  nativeId: string
  number: string
  detailPath: string
  issuedOn: string | null
}

export type OdooDocumentReadProfile = {
  invoiceDateField: string
  invoiceNumberField: string
  pdfLinkClass: string
}

export const defaultOdooDocumentReadProfile: OdooDocumentReadProfile = {
  invoiceDateField: 'invoice_date',
  invoiceNumberField: 'invoice_number',
  pdfLinkClass: 'o_download_btn'
}

const invoiceDateLabels = new Set([
  'invoice date',
  'bill date',
  "date d'emission",
  'date de facture',
  'date de facturation'
])
const totalLabel = /^(?:total(?: ttc| general)?|invoice total|amount total)$/
const emptyLabels = new Set([
  'there are currently no invoices and payments for your account',
  "il n'y a actuellement aucune facture ni aucun paiement pour votre compte",
  "il n'y a actuellement pas de factures ni de paiements pour votre compte",
  "il n'y a actuellement aucune facture et aucun paiement pour votre compte",
  "il n'y a actuellement aucune facture ou aucun paiement pour votre compte"
])
const invoiceActions = new Set(['view', 'voir', 'open', 'ouvrir', 'download', 'telecharger', 'pdf'])

function normalize(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replaceAll('’', "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.:\s]+$/, '')
}

function cells(row: HtmlElement): HtmlElement[] {
  return row.children.filter(
    (node): node is HtmlElement =>
      node.type === 'element' && (node.tagName === 'td' || node.tagName === 'th')
  )
}

function isDateField(node: HtmlElement, field: string): boolean {
  return (
    attribute(node, 'name') === field ||
    attribute(node, 'data-oe-field') === field ||
    attribute(node, 'itemprop') === 'dateIssued' ||
    attribute(node, 'id') === field
  )
}

function paginatedNext(
  root: ReturnType<typeof parseHtml>,
  portal: OdooWebsitePortal
): string | null {
  for (const link of elements(
    root,
    (node) => node.tagName === 'a' && attribute(node, 'rel') === 'next'
  )) {
    const current = odooInvoicePageLink(attribute(link, 'href'), portal)
    if (current) {
      return current.path
    }
  }
  for (const pager of elements(
    root,
    (node) => hasClass(node, 'pagination') || hasClass(node, 'o_portal_pager')
  )) {
    const active = elements(
      pager,
      (node) => hasClass(node, 'active') || attribute(node, 'aria-current') === 'page'
    )[0]
    const current = active ? Number(textContent(active).trim()) : 0
    for (const anchor of elements(pager, (node) => node.tagName === 'a')) {
      const candidate = odooInvoicePageLink(attribute(anchor, 'href'), portal)
      const label = normalize(
        attribute(anchor, 'aria-label') || attribute(anchor, 'title') || textContent(anchor)
      )
      const next = /^(?:next(?: page)?|suivante?|page suivante|[›»])$/.test(label)
      if (candidate && (next || (current > 0 && candidate.page === current + 1))) {
        return candidate.path
      }
    }
  }
  return null
}

export function parseOdooInvoiceList(
  html: string,
  portal: OdooWebsitePortal,
  profile: OdooDocumentReadProfile = defaultOdooDocumentReadProfile
): {
  rows: OdooInvoiceRow[]
  nextPath: string | null
  recognized: boolean
} {
  if (html.length > htmlLimit) {
    return { rows: [], nextPath: null, recognized: false }
  }
  const root = parseHtml(html)
  const { invoices: listing } = portal.routes
  const monthFirst = isUSDate(root)
  const matchesDateField = (node: HtmlElement) => isDateField(node, profile.invoiceDateField)
  const matchesNumberField = (node: HtmlElement) =>
    attribute(node, 'name') === profile.invoiceNumberField ||
    attribute(node, 'data-oe-field') === profile.invoiceNumberField
  const rows = new Map<string, OdooInvoiceRow>()
  let recognized = false
  for (const table of elements(root, (node) => node.tagName === 'table').slice(0, 50)) {
    const lines = elements(table, (node) => node.tagName === 'tr').slice(0, 500)
    const heading = lines.find((line) => cells(line).some((cell) => cell.tagName === 'th'))
    const headers = heading ? cells(heading) : []
    const dateIndex = headers.findIndex(
      (cell) => matchesDateField(cell) || invoiceDateLabels.has(normalize(textContent(cell)))
    )
    const numberIndex = headers.findIndex(matchesNumberField)
    recognized ||= dateIndex !== -1 && numberIndex !== -1
    for (const line of lines) {
      const lineCells = cells(line)
      const numberField = elements(line, matchesNumberField)[0] ?? lineCells[numberIndex]
      for (const anchor of elements(line, (node) => node.tagName === 'a')) {
        const href = observedOdooInvoiceUrl(attribute(anchor, 'href'), portal)
        const nativeId = href && odooInvoiceDetailId(href.pathname, listing)
        const label = textContent(anchor).trim().replace(/\s+/g, ' ')
        const number =
          numberField && (!label || invoiceActions.has(normalize(label)))
            ? textContent(numberField).trim().replace(/\s+/g, ' ')
            : label
        if (
          !href ||
          !nativeId ||
          !number ||
          number.length > 120 ||
          invoiceActions.has(normalize(number)) ||
          rows.has(nativeId) ||
          href.searchParams.has('report_type')
        ) {
          continue
        }
        recognized = true
        const date = elements(line, matchesDateField)[0] ?? lineCells[dateIndex]
        rows.set(nativeId, {
          nativeId,
          number,
          detailPath: `${listing}/${nativeId}`,
          issuedOn: date ? elementDate(date, monthFirst) : null
        })
        if (rows.size >= 250) {
          return { rows: [...rows.values()], nextPath: paginatedNext(root, portal), recognized }
        }
        break
      }
    }
  }
  recognized ||= elements(root, (node) => node.tagName === 'p' && hasClass(node, 'alert')).some(
    (node) => emptyLabels.has(normalize(textContent(node)))
  )
  return {
    rows: [...rows.values()],
    nextPath: recognized ? paginatedNext(root, portal) : null,
    recognized
  }
}

function totalOf(nodes: HtmlElement[]): number | null {
  const totals = new Set<number>()
  for (const node of nodes) {
    const value = textContent(node)
    const amount = /€|\bEUR\b/i.test(value) ? parseEuroCents(value) : null
    if (amount !== null && amount !== undefined) {
      totals.add(amount)
    }
  }
  return totals.size === 1 ? ([...totals][0] ?? null) : null
}

function pdfLink(
  root: ReturnType<typeof parseHtml>,
  row: OdooInvoiceRow,
  portal: OdooWebsitePortal,
  profile: OdooDocumentReadProfile
): string | null {
  for (const node of elements(root, (candidate) => candidate.tagName === 'a')) {
    const marked =
      hasClass(node, profile.pdfLinkClass) ||
      Object.hasOwn(node.properties, 'download') ||
      /^(download|telecharger)(?:\s|$)/.test(
        normalize(attribute(node, 'title') || textContent(node))
      )
    if (!marked) {
      continue
    }
    const url = observedOdooInvoiceUrl(attribute(node, 'href'), portal, row.detailPath)
    if (!url || (url.pathname !== row.detailPath && url.pathname !== `${row.detailPath}/`)) {
      continue
    }
    const reports = url.searchParams.getAll('report_type')
    const downloads = url.searchParams.getAll('download')
    if (
      reports.length === 1 &&
      reports[0] === 'pdf' &&
      downloads.length === 1 &&
      downloads[0] === 'true'
    ) {
      return `${row.detailPath}?report_type=pdf&download=true`
    }
  }
  return null
}

export function parseOdooInvoiceDetails(
  html: string,
  row: OdooInvoiceRow,
  portal: OdooWebsitePortal,
  profile: OdooDocumentReadProfile = defaultOdooDocumentReadProfile
): {
  totalCents: number | null
  issuedOn: string | null
  pdfPath: string | null
} {
  const { invoices: listing } = portal.routes
  if (
    html.length > htmlLimit ||
    row.detailPath !== `${listing}/${row.nativeId}` ||
    odooInvoiceDetailId(row.detailPath, listing) !== row.nativeId
  ) {
    return { totalCents: null, issuedOn: row.issuedOn, pdfPath: null }
  }
  const root = parseHtml(html)
  const monthFirst = isUSDate(root)
  const explicit = elements(
    root,
    (node) =>
      attribute(node, 'data-oe-field') === 'amount_total' ||
      attribute(node, 'name') === 'amount_total'
  )
  const labeled = elements(root, (node) => node.tagName === 'tr').flatMap((line) => {
    const [label, value] = cells(line)
    return label && value && totalLabel.test(normalize(textContent(label))) ? [value] : []
  })
  const newerSidebar = elements(root, (node) => hasClass(node, 'o_portal_invoice_sidebar')).flatMap(
    (sidebar) =>
      elements(
        sidebar,
        (node) =>
          node.tagName === 'h2' &&
          hasClass(node, 'mb-0') &&
          hasClass(node, 'text-break') &&
          hasClass(node, 'mx-auto')
      )
  )
  let issuedOn = row.issuedOn
  if (!issuedOn) {
    for (const field of elements(root, (node) => isDateField(node, profile.invoiceDateField))) {
      issuedOn = elementDate(field, monthFirst)
      if (issuedOn) {
        break
      }
    }
  }
  return {
    totalCents: totalOf([...explicit, ...labeled, ...newerSidebar]),
    issuedOn,
    pdfPath: pdfLink(root, row, portal, profile)
  }
}

export { isSupplierPdf as isOdooPdf } from './supplier-invoice-file'
