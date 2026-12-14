import { createHash } from 'node:crypto'
import type { Element, Root } from 'hast'
import type { PegolottiEasyCmdInvoiceSource } from '../../shared/pegolotti-connector-manifest'
import { parseConnectorHtml, requireSupplierResponse } from './declarative-supplier-response'
import { easyCmdLoginPath } from './easycmd-catalogue-reader'
import type { SupplierCollectionContext, SupplierInvoice } from './supplier-adapter'
import { attribute, elements, textContent } from './supplier-html'
import { readSupplierPortalPdf } from './supplier-portal-pdf'
import { documentNumber, invoiceDate } from './supplier-invoice-text'
import { isSupplierPortalPushback } from './supplier-portal-pass'
import { sameSupplierOrigin } from './supplier-portal-origin'

const safePath = /^\/(?:[\w.~%-]+\/)*[\w.~%-]+\/?$/
const forbidden =
  /(?:logoff|logout|annul|cancel|delete|supprim|creat|paiement|payment|confirm|checkout|submit|update)/i
const invoiceLabel = /\b(factures?|invoices?|avoirs?|credit notes?)\b/iu
const invoiceNumber =
  /^(?:facture|invoice|avoir|credit note)\s*(?:n[°o#]\s*)?([A-Z0-9._/-]+)\s*(?:\(PDF\))?$/i
const documentId = /^[A-Za-z0-9_-]{1,64}$/

type InvoiceCandidate = {
  url: URL
  parameter: string
  id: string
  number: string
  issuedOn: string | null
}

function anchorUrl(anchor: Element, base: URL): URL | null {
  const href = attribute(anchor, 'href')
  const method = attribute(anchor, 'data-method') ?? attribute(anchor, 'data-turbo-method')
  if (!href || (method && method.toLowerCase() !== 'get') || attribute(anchor, 'onclick')) {
    return null
  }
  const url = URL.parse(href, base)
  return url && isEasyCmdInvoiceReadUrl(url, base.origin) ? url : null
}

export function isEasyCmdInvoiceReadUrl(url: URL, origin: string): boolean {
  return (
    Boolean(sameSupplierOrigin(url.href, origin)) &&
    !url.hash &&
    safePath.test(url.pathname) &&
    !url.pathname.includes('%') &&
    !forbidden.test(url.pathname)
  )
}

function label(anchor: Element): string {
  return [textContent(anchor), attribute(anchor, 'aria-label'), attribute(anchor, 'title')]
    .filter(Boolean)
    .join(' ')
}

export function invoiceListingLinks(document: Root, base: URL): URL[] {
  const paths = new Map<string, URL>()
  for (const anchor of elements(document, (node) => node.tagName === 'a')) {
    if (!invoiceLabel.test(label(anchor))) {
      continue
    }
    const url = anchorUrl(anchor, base)
    if (url && !url.search && !/\.pdf$/i.test(url.pathname) && url.pathname !== base.pathname) {
      paths.set(url.pathname, url)
    }
  }
  return [...paths.values()]
}

export function invoiceDocumentLinks(document: Root, base: URL): InvoiceCandidate[] {
  return elements(document, (node) => node.tagName === 'a').flatMap((anchor) => {
    const rawNumber =
      attribute(anchor, 'data-invoice-number') ?? invoiceNumber.exec(textContent(anchor))?.[1]
    const number = rawNumber && documentNumber(rawNumber)
    if (!number) {
      return []
    }
    const url = anchorUrl(anchor, base)
    if (!url || url.searchParams.size !== 1) {
      return []
    }
    const [parameter, id] = [...url.searchParams][0]!
    if (
      !/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(parameter) ||
      /token|secret|session|password|cookie|nonce|auth|redirect/i.test(parameter) ||
      !documentId.test(id)
    ) {
      return []
    }
    const issuedOn = invoiceDate(attribute(anchor, 'data-issued-on') ?? '')
    return [{ url, parameter, id, number, issuedOn }]
  })
}

export function isConfiguredEasyCmdInvoiceRead(
  url: URL,
  origin: string,
  source: PegolottiEasyCmdInvoiceSource
): boolean {
  if (!isEasyCmdInvoiceReadUrl(url, origin)) {
    return false
  }
  return (
    (url.pathname === source.listPath && !url.search) ||
    (url.pathname === source.pdfPath &&
      url.searchParams.size === 1 &&
      documentId.test(url.searchParams.get(source.idParameter) ?? ''))
  )
}

export async function easyCmdInvoiceHtml(response: Response, expected: URL): Promise<Root> {
  requireSupplierResponse(response, new URL(easyCmdLoginPath, expected.origin))
  if (
    response.url !== expected.href ||
    response.redirected ||
    !/^text\/html\b/i.test(response.headers.get('content-type') ?? '')
  ) {
    throw new Error('La rubrique des factures ne fournit pas la page attendue.')
  }
  return parseConnectorHtml(await response.text())
}

export async function readEasyCmdInvoices(
  supplierId: string,
  origin: string,
  source: PegolottiEasyCmdInvoiceSource,
  read: (path: string, accept?: string) => Promise<Response>,
  context: SupplierCollectionContext
) {
  const listing = new URL(source.listPath, origin)
  const document = await easyCmdInvoiceHtml(await read(listing.href), listing)
  const candidates = invoiceDocumentLinks(document, listing).filter(
    ({ url, parameter }) => url.pathname === source.pdfPath && parameter === source.idParameter
  )
  const invoices: SupplierInvoice[] = []
  let incomplete = candidates.length === 0
  const seen = new Set<string>()
  for (const candidate of candidates) {
    const id = createHash('sha256')
      .update(JSON.stringify([supplierId, candidate.id, candidate.number]))
      .digest('hex')
    if (context.knownInvoices.has(id) || seen.has(id)) {
      continue
    }
    seen.add(id)
    if (context.deferredInvoiceFiles?.has(id)) {
      incomplete = true
      continue
    }
    let response: Response | null
    try {
      response = await context.downloadInvoice(
        () => read(candidate.url.href, 'application/pdf'),
        id
      )
    } catch (error) {
      // Keep the PDFs this pass already read; the paused pass resumes the rest.
      if (!isSupplierPortalPushback(error)) {
        throw error
      }
      incomplete = true
      break
    }
    if (response && (response.ok || response.status === 401 || response.status === 403)) {
      requireSupplierResponse(response, new URL(easyCmdLoginPath, origin))
    }
    const pdf = response && (await readSupplierPortalPdf(response, candidate.url))
    if (!pdf) {
      incomplete = true
      if (!response || response.status === 429 || response.status === 503) {
        break
      }
      continue
    }
    invoices.push({
      id,
      number: candidate.number,
      issuedOn: candidate.issuedOn,
      totalCents: null,
      currency: 'EUR',
      pdf
    })
  }
  return {
    invoices,
    ...(incomplete && { notice: 'Certaines factures du portail restent indisponibles.' })
  }
}
