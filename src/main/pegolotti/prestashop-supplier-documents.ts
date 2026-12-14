import { setTimeout as delay } from 'node:timers/promises'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { requireDeclarativeSupplierRoute } from './declarative-supplier-route'
import { pdfTextViaWorker } from '../google/google-pdf-text-client'
import { declarativeSupplierFingerprint } from './declarative-supplier-payloads'
import { parseConnectorHtml, requireSupplierResponse } from './declarative-supplier-response'
import { readSupplierPortalPdf } from './supplier-portal-pdf'
import {
  parsePrestaShopHistory,
  parsePrestaShopOrder,
  prestaShopOrderInvoiceLink,
  type PrestaShopOrderSummary
} from './prestashop-order-document'
import { readPrestaShopPageData } from './prestashop-page-data'
import {
  SupplierLoginRequired,
  type SupplierCollectionContext,
  type SupplierDocumentCollection,
  type SupplierDocumentOperation,
  type SupplierInvoice,
  type SupplierOrder
} from './supplier-adapter'
import { SupplierPortalContractError, supplierFailureLog } from './supplier-failure-log'
import { parseSupplierInvoice } from './supplier-invoice-parser'

type ReadPage = (path: string, accept?: string) => Promise<Response>
// A safety bound against looping portals; a healthy history ends long before.
const maxHistoryPages = 1_000
// Bounded proofs only: a collection pass details every pending order in one go.
export const maxPrestaShopDocumentDetails = 120
export const prestaShopDocumentReadWindowMs = 3 * 60_000
export const prestaShopDocumentReadSpacingMs = 250

export function readPrestaShopAccountKey(
  document: ReturnType<typeof parseConnectorHtml>,
  origin: string
): string | null {
  const customer = readPrestaShopPageData(document)?.customer
  if (
    !customer ||
    typeof customer !== 'object' ||
    !('is_logged' in customer) ||
    customer.is_logged !== true
  ) {
    return null
  }
  if ('email' in customer && typeof customer.email === 'string') {
    const email = customer.email.trim().toLowerCase()
    if (email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return declarativeSupplierFingerprint(origin, email)
    }
  }
  return null
}

export async function readPrestaShopProtectedPage(
  read: ReadPage,
  url: URL,
  login?: URL,
  expected?: string
) {
  const response = await read(url.href, 'text/html, application/xhtml+xml')
  requireSupplierResponse(response, login)
  if (
    response.url !== url.href ||
    response.redirected ||
    !/^(?:text\/html|application\/xhtml\+xml)\b/i.test(response.headers.get('content-type') ?? '')
  ) {
    throw new SupplierPortalContractError(
      'Le document PrestaShop ne correspond pas à la page attendue.'
    )
  }
  const document = parseConnectorHtml(await response.text())
  const account = readPrestaShopAccountKey(document, url.origin)
  if (!account || (expected && account !== expected)) {
    throw new SupplierLoginRequired('Reconnecte le compte sur le portail fournisseur.')
  }
  return { document, account }
}

export async function readPrestaShopOrderHistory(
  page: (url: URL) => Promise<Awaited<ReturnType<typeof readPrestaShopProtectedPage>>>,
  start: URL
) {
  const orders = new Map<string, PrestaShopOrderSummary>()
  let next: string | null = start.href
  let incomplete = false
  let pages = 0
  for (let pageIndex = 0; next && pageIndex < maxHistoryPages; pageIndex++) {
    const url = new URL(next)
    try {
      const { document } = await page(url)
      const history = parsePrestaShopHistory(document, url, start.pathname)
      if (!history.recognized) {
        throw new SupplierPortalContractError(
          'L’historique des commandes PrestaShop n’a pas été reconnu.'
        )
      }
      pages++
      for (const summary of history.orders) {
        if (!orders.has(summary.orderId)) {
          orders.set(summary.orderId, summary)
        }
      }
      incomplete ||= history.incomplete
      next = history.nextPath
    } catch (error) {
      if (pageIndex === 0 || error instanceof SupplierLoginRequired) {
        throw error
      }
      incomplete = true
      break
    }
  }
  return { orders: [...orders.values()], pages, incomplete: incomplete || next !== null }
}

async function downloadInvoice(
  supplierId: PegolottiLiveSupplierId,
  layout: PegolottiDeclarativeSupplierManifest['invoiceLayout'],
  read: ReadPage,
  login: URL,
  summary: PrestaShopOrderSummary,
  url: URL,
  context: SupplierCollectionContext
): Promise<SupplierInvoice | 'known' | 'unavailable' | 'stopped'> {
  const id = declarativeSupplierFingerprint(supplierId, summary.orderId)
  if (context.knownInvoices.has(id)) {
    return 'known'
  }
  if (context.deferredInvoiceFiles?.has(id)) {
    return 'unavailable'
  }
  const response = await context.downloadInvoice(() => read(url.href, 'application/pdf'), id)
  // A bounded proof leaves the remaining PDFs unread on purpose.
  if (!response) {
    return 'stopped'
  }
  requireSupplierResponse(response, login)
  const pdf = await readSupplierPortalPdf(response, url)
  if (!pdf) {
    throw new Error('Le document fourni ne correspond pas à un PDF.')
  }
  const { text } = await pdfTextViaWorker(new Uint8Array(pdf))
  const invoice = parseSupplierInvoice(supplierId, text, [], layout)
  // Unread layouts keep the PDF under the order reference so the layout repair can learn from it.
  const number =
    invoice.documentType === 'invoice'
      ? invoice.number
      : invoice.documentType === null && text.trim()
        ? `${summary.order.reference}#${summary.orderId}`
        : null
  if (!number) {
    throw new Error('Le numéro de facture publié n’a pas pu être vérifié.')
  }
  return {
    id,
    number,
    issuedOn: invoice.issuedOn,
    totalCents: invoice.totalTtcCents,
    currency: 'EUR',
    pdf
  }
}

function detailBatch(pending: PrestaShopOrderSummary[], revision: number, limit: number) {
  if (pending.length <= limit) {
    return pending
  }
  const offset = ((Math.max(1, revision) - 1) * limit) % pending.length
  return [...pending.slice(offset), ...pending.slice(0, offset)].slice(0, limit)
}

export async function collectPrestaShopDocuments(
  supplierId: PegolottiLiveSupplierId,
  manifest: PegolottiDeclarativeSupplierManifest,
  read: ReadPage,
  account: string,
  revision: number,
  context: SupplierCollectionContext
): Promise<SupplierDocumentCollection> {
  const login = new URL(manifest.loginPath, manifest.origin)
  const detailLimit = context.documentDetailLimit ?? Number.POSITIVE_INFINITY
  if (
    context.documentDetailLimit !== undefined &&
    (!Number.isInteger(detailLimit) ||
      detailLimit < 0 ||
      detailLimit > maxPrestaShopDocumentDetails)
  ) {
    throw new SupplierPortalContractError('La limite de détails documentaires est invalide.')
  }
  const history = new URL(requireDeclarativeSupplierRoute(manifest, 'orders'), manifest.origin)
  const page = (url: URL) => readPrestaShopProtectedPage(read, url, login, account)
  const summaries = await readPrestaShopOrderHistory(page, history)
  const includeOrders = context.documentOperation !== 'invoice-list'
  const includeInvoices =
    context.documentOperation !== 'orders' && manifest.invoiceImport?.mode === 'portal'
  const known = context.knownOrderDetails ?? new Set<string>()
  const pending = new Set(
    includeOrders ? summaries.orders.filter(({ order }) => !known.has(order.id)) : []
  )
  const invoiceDetails = includeInvoices
    ? summaries.orders.filter(
        (summary) =>
          !pending.has(summary) &&
          !summary.invoice &&
          !context.knownInvoices.has(declarativeSupplierFingerprint(supplierId, summary.orderId))
      )
    : []
  const orderDetails = detailBatch([...pending], revision, detailLimit)
  const selected = new Set([
    ...orderDetails,
    ...detailBatch(invoiceDetails, revision, detailLimit).slice(
      0,
      detailLimit - orderDetails.length
    )
  ])
  const orders = new Map<string, SupplierOrder>()
  const invoices: SupplierInvoice[] = []
  let incomplete = summaries.incomplete || selected.size < pending.size + invoiceDetails.length
  let readingBlocked = false
  let pdfsStopped = false
  let failureReported = false
  // Only bounded proofs keep a reading window; a pass relies on the portal pacer.
  const detailDeadline =
    context.documentDetailLimit === undefined
      ? Number.POSITIVE_INFINITY
      : Date.now() + prestaShopDocumentReadWindowMs
  function reportFailure(operation: SupplierDocumentOperation, error: unknown): void {
    incomplete = true
    const { code } = supplierFailureLog(error)
    readingBlocked ||= code === 'temporary-unavailable' || code === 'portal-access-denied'
    if (!failureReported || readingBlocked) {
      context.reportReadFailure?.(operation, error)
      failureReported = true
    }
  }
  for (const summary of summaries.orders) {
    let order = summary.order
    let invoice = summary.invoice
    if (selected.has(summary) && !readingBlocked && Date.now() < detailDeadline) {
      try {
        await delay(prestaShopDocumentReadSpacingMs)
        const { document } = await page(summary.detail)
        order = parsePrestaShopOrder(document, summary)
        invoice ??= prestaShopOrderInvoiceLink(document, summary.detail, summary.orderId)
        if (order.detailsStatus === 'available') {
          pending.delete(summary)
        }
      } catch (error) {
        if (error instanceof SupplierLoginRequired) {
          throw error
        }
        reportFailure(context.documentOperation ?? 'orders', error)
      }
    } else if (selected.has(summary)) {
      incomplete = true
    }
    orders.set(order.id, order)
    if (includeInvoices && invoice && !readingBlocked && !pdfsStopped) {
      try {
        const result = await downloadInvoice(
          supplierId,
          manifest.invoiceLayout,
          read,
          login,
          summary,
          invoice,
          context
        )
        if (result === 'stopped') {
          pdfsStopped = true
        } else if (result === 'unavailable') {
          incomplete = true
        } else if (result !== 'known') {
          invoices.push(result)
        }
      } catch (error) {
        if (error instanceof SupplierLoginRequired) {
          throw error
        }
        reportFailure('invoice-list', error)
      }
    }
  }
  return {
    ...(includeOrders && {
      orders: [...orders.values()],
      orderCoverage: { pages: summaries.pages, complete: !summaries.incomplete }
    }),
    invoices,
    ...(pending.size
      ? {
          notice:
            pending.size === 1
              ? 'Une commande du portail reste à détailler.'
              : `${pending.size} commandes du portail restent à détailler.`
        }
      : incomplete && { notice: 'Certaines commandes ou factures du portail restent à vérifier.' })
  }
}
