import type { Element, Root } from 'hast'
import {
  readConnectorOrderDocument,
  type createConnectorObservationSession
} from './connector-portal-observation'
import { invoiceDocumentLinks, invoiceListingLinks } from './easycmd-invoice-reader'
import {
  observedEasyCmdOrderDetails,
  easyCmdTableRows,
  observedEasyCmdOrderDetail,
  readEasyCmdOrderLines
} from './easycmd-order-detail'
import {
  easyCmdOrderListPage,
  easyCmdOrderPaths,
  hasOtherOrderListPage
} from './easycmd-order-list-pages'
import { attribute, elements, textContent } from './supplier-html'
import { sameSupplierOrigin } from './supplier-portal-origin'
import { describeConnectorPortalDocument } from './connector-portal-evidence'
import { isConnectorDocumentReadPath } from './connector-portal-route-policy'
import { describeConnectorPortalScripts } from './connector-portal-script-evidence'

const maxOrderEvidencePages = 3
const maxDiagnosisPages = 10
const maxDiagnosisDetails = 30
const orderColumn =
  /^(?:date(?: de (?:commande|validation|livraison))?|n[°o]?(?: de)? commande|commande|code(?: client| article| produit)?|r[ée]f[ée]rence(?: article| produit)?|libell[ée](?: de l.article)?|d[ée]signation|article|produit|quantit[ée](?: command[ée]e)?|qt[ée]|unit[ée]|colis|conditionnement|prix(?: de vente| unitaire)?(?: ht| ttc)?|p\.?u\.?(?: ht| ttc)?|taux de tva|tva|remise|promotion|(?:sous[- ]?)?total(?: ht| ttc)?|montant(?: ht| ttc)?|actions?)(?:\s*€)?$/iu

type ObservationSession = ReturnType<typeof createConnectorObservationSession>
function orderTableShape(document: Root) {
  return elements(document, (node) => node.tagName === 'table')
    .slice(0, 8)
    .map((table) => {
      const rows = easyCmdTableRows(table)
      const tags = (row: Element, name: string) =>
        row.children.filter(
          (node): node is Element => node.type === 'element' && node.tagName === name
        )
      const header = rows.find((row) => tags(row, 'th').length > 0)
      const columns = header
        ? tags(header, 'th')
            .slice(0, 20)
            .map((cell) => {
              const label = textContent(cell)
              return orderColumn.test(label) ? label : null
            })
        : []
      const dataRows = rows.map((row) => tags(row, 'td').length).filter((count) => count > 0)
      return { columns, rowCount: dataRows.length, cellCounts: [...new Set(dataRows)].slice(0, 8) }
    })
}

function observedOrderPages(document: Root, current: URL, state: keyof typeof easyCmdOrderPaths) {
  const pages = new Map<number, URL>()
  for (const anchor of elements(document, (node) => node.tagName === 'a')) {
    const href = attribute(anchor, 'href')
    const url = href && URL.parse(href, current)
    if (url && sameSupplierOrigin(url.href, current.origin)) {
      const page = easyCmdOrderListPage(url, state)
      if (page !== null) {
        pages.set(page, url)
      }
    }
  }
  return pages
}

export async function observeConnectorOrderHistory(
  session: ObservationSession,
  origin: string,
  state: keyof typeof easyCmdOrderPaths,
  isCurrent: () => boolean,
  diagnoseDocuments = false
) {
  const visited: { page: number; tables: ReturnType<typeof orderTableShape> }[] = []
  const invoiceListings = new Set<string>()
  let invoiceDocumentLinksObserved = 0
  const readLinks = new Set<string>()
  const observeInvoices = (document: Root, page: URL) => {
    for (const url of invoiceListingLinks(document, page)) {
      invoiceListings.add(url.pathname)
    }
    invoiceDocumentLinksObserved += invoiceDocumentLinks(document, page).length
  }
  const observeReads = (document: Root, page: URL) => {
    if (!diagnoseDocuments) {
      return
    }
    const { evidence, blockedPaths } = describeConnectorPortalDocument(document, page)
    for (const blockedPath of blockedPaths) {
      session.blockedPaths.add(blockedPath)
    }
    for (const { path } of evidence.links) {
      if (
        readLinks.size < 90 &&
        isConnectorDocumentReadPath(path) &&
        !session.blockedPaths.has(path.toLowerCase())
      ) {
        readLinks.add(path)
        session.paths.add(path)
      }
    }
    for (const script of describeConnectorPortalScripts(document, page)) {
      if (session.scriptPages.size < 128) {
        session.scriptPages.set(script, page.pathname)
      }
    }
  }
  const observed = new Set<number>([1])
  const path = easyCmdOrderPaths[state]
  let next: URL | undefined = new URL(path, origin)
  let detail: URL | undefined
  const diagnosticDetails = new Map<string, URL>()
  let paginated = false
  const pageLimit = diagnoseDocuments ? maxDiagnosisPages : maxOrderEvidencePages
  for (let page = 1; next && page <= pageLimit; page += 1) {
    const document = await readConnectorOrderDocument(session, next, isCurrent)
    observeInvoices(document, next)
    observeReads(document, next)
    visited.push({ page, tables: orderTableShape(document) })
    detail ??= observedEasyCmdOrderDetail(document, next)
    if (diagnoseDocuments) {
      for (const target of observedEasyCmdOrderDetails(document, next)) {
        diagnosticDetails.set(target.href, target)
      }
    }
    const linkedPages = observedOrderPages(document, next, state)
    paginated ||= hasOtherOrderListPage(linkedPages, page)
    for (const number of linkedPages.keys()) {
      observed.add(number)
    }
    next = linkedPages.get(page + 1)
  }

  let details: {
    path: string
    tables: ReturnType<typeof orderTableShape> | null
    orderLines: number | null
  } | null = null
  let withLines = 0
  let unreadable = 0
  let withoutLines = 0
  const candidates = diagnoseDocuments
    ? [...diagnosticDetails.values()].slice(0, maxDiagnosisDetails)
    : detail
      ? [detail]
      : []
  for (const candidate of candidates) {
    try {
      const document = await readConnectorOrderDocument(session, candidate, isCurrent)
      observeInvoices(document, candidate)
      observeReads(document, candidate)
      const orderLines = readEasyCmdOrderLines(document)?.length ?? null
      if (orderLines === null) {
        withoutLines += 1
      } else {
        withLines += 1
      }
      details ??= {
        path: candidate.pathname,
        tables: orderTableShape(document),
        orderLines
      }
    } catch {
      if (!isCurrent()) {
        throw new Error('La session du portail a changé.')
      }
      unreadable += 1
      details ??= { path: candidate.pathname, tables: null, orderLines: null }
    }
  }
  const hasUnvisitedPages = next || [...observed].some((page) => page > visited.length)
  const coverage =
    state === 'validated' && !paginated ? 'latest' : hasUnvisitedPages ? 'sampled' : 'all-linked'
  return {
    path,
    visited,
    observedPageCount: observed.size,
    coverage,
    details,
    invoiceListings: [...invoiceListings].slice(0, 8),
    invoiceDocumentLinksObserved,
    ...(diagnoseDocuments && {
      documentDiagnosis: {
        detailsLinked: diagnosticDetails.size,
        detailsConsulted: candidates.length,
        withLines,
        withoutLines,
        unreadable,
        readLinks: [...readLinks].filter((path) => !session.blockedPaths.has(path.toLowerCase())),
        scripts: [...session.scriptPages.keys()]
      }
    })
  } as const
}
