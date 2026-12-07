import { setTimeout as delay } from 'node:timers/promises'
import { parsePrestaShopOrder, prestaShopOrderInvoiceLink } from './prestashop-order-document'
import {
  maxPrestaShopDocumentDetails,
  prestaShopDocumentReadSpacingMs,
  prestaShopDocumentReadWindowMs,
  readPrestaShopOrderHistory,
  readPrestaShopProtectedPage
} from './prestashop-supplier-documents'
import { readSupplierPortalPdf } from './supplier-portal-pdf'
import { parseConnectorHtml } from './declarative-supplier-response'
import { textContent } from './supplier-html'
import { SupplierLoginRequired } from './supplier-adapter'

type DocumentStatus = 'verified' | 'unavailable' | 'not-observed'
type InvoiceCoverage = 'all-linked' | 'sampled' | 'incomplete' | 'supplier-disabled'

async function invoiceDisabledBySupplier(response: Response, expected: URL): Promise<boolean> {
  if (
    !response.ok ||
    response.url !== expected.href ||
    response.redirected ||
    !/^text\/(?:html|plain)\b/i.test(response.headers.get('content-type') ?? '') ||
    !response.body
  ) {
    void response.body?.cancel().catch(() => {})
    return false
  }
  const reader = response.body.getReader()
  const parts: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) {
        break
      }
      length += value.byteLength
      if (length > 8192) {
        return false
      }
      parts.push(value)
    }
  } finally {
    void reader.cancel().catch(() => {})
  }
  const text = textContent(parseConnectorHtml(Buffer.concat(parts).toString('utf8')))
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
  return /^Les factures sont desactivees sur cette boutique\.?$/i.test(text)
}

export async function verifyObservedPrestaShopDocuments(
  read: (path: string, accept?: string) => Promise<Response>,
  accountUrl: URL,
  historyUrl: URL,
  isCurrent: () => boolean
) {
  const assertCurrent = () => {
    if (!isCurrent()) {
      throw new Error('La session du portail a changé.')
    }
  }
  assertCurrent()
  const { account } = await readPrestaShopProtectedPage(read, accountUrl)
  const page = async (url: URL) => {
    assertCurrent()
    const result = await readPrestaShopProtectedPage(read, url, undefined, account)
    assertCurrent()
    return result
  }
  const history = await readPrestaShopOrderHistory(page, historyUrl)
  assertCurrent()
  let details: DocumentStatus = history.orders.length ? 'unavailable' : 'not-observed'
  let invoices: DocumentStatus = 'not-observed'
  let disabled = false
  let failed = false
  let checkedOrderDetails = 0
  const checkedInvoices = new Set<string>()
  const candidates = new Set(
    history.orders.flatMap(({ invoice }) => (invoice ? [invoice.href] : []))
  )
  const deadline = Date.now() + prestaShopDocumentReadWindowMs
  async function checkInvoice(target: URL): Promise<DocumentStatus> {
    candidates.add(target.href)
    if (
      invoices === 'verified' ||
      disabled ||
      checkedInvoices.has(target.href) ||
      checkedInvoices.size >= maxPrestaShopDocumentDetails ||
      Date.now() >= deadline
    ) {
      return invoices
    }
    assertCurrent()
    checkedInvoices.add(target.href)
    try {
      await delay(prestaShopDocumentReadSpacingMs)
      const response = await read(target.href, 'application/pdf')
      assertCurrent()
      const diagnostic = response.clone()
      Object.defineProperties(diagnostic, {
        url: { value: response.url },
        redirected: { value: response.redirected }
      })
      disabled = await invoiceDisabledBySupplier(diagnostic, target)
      if (disabled) {
        invoices = 'unavailable'
        return invoices
      }
      const pdf = await readSupplierPortalPdf(response, target)
      invoices = pdf ? 'verified' : 'unavailable'
      failed ||= !response.ok
    } catch (error) {
      if (error instanceof SupplierLoginRequired) {
        throw error
      }
      failed = true
      invoices = 'unavailable'
    }
    assertCurrent()
    return invoices
  }
  for (const { invoice } of history.orders) {
    if (invoice) {
      invoices = await checkInvoice(invoice)
    }
    if (invoices === 'verified' || disabled) {
      break
    }
  }
  for (const summary of history.orders.slice(0, maxPrestaShopDocumentDetails)) {
    if (Date.now() >= deadline) {
      break
    }
    let invoice = summary.invoice
    try {
      await delay(prestaShopDocumentReadSpacingMs)
      const detail = await page(summary.detail)
      checkedOrderDetails++
      if (parsePrestaShopOrder(detail.document, summary).detailsStatus === 'available') {
        details = 'verified'
      }
      invoice ??= prestaShopOrderInvoiceLink(detail.document, summary.detail, summary.orderId)
    } catch (error) {
      if (error instanceof SupplierLoginRequired) {
        throw error
      }
      failed = true
    }
    if (invoice) {
      invoices = await checkInvoice(invoice)
    }
    assertCurrent()
    if (details === 'verified' && (invoices === 'verified' || disabled)) {
      break
    }
  }
  await page(accountUrl)
  assertCurrent()
  const coverage: InvoiceCoverage = disabled
    ? 'supplier-disabled'
    : history.incomplete || failed
      ? 'incomplete'
      : checkedOrderDetails === history.orders.length && checkedInvoices.size === candidates.size
        ? 'all-linked'
        : 'sampled'
  return {
    accountPath: accountUrl.pathname,
    historyPath: historyUrl.pathname,
    orderCount: history.orders.length,
    details,
    invoices,
    pagination: history.pages > 1 || history.incomplete,
    incomplete: history.incomplete || failed,
    historyPages: history.pages,
    checkedOrderDetails,
    checkedInvoiceLinks: checkedInvoices.size,
    invoiceCandidates: candidates.size,
    invoiceCoverage: coverage,
    ...(disabled ? { invoiceUnavailableReason: 'disabled-by-supplier' as const } : {})
  }
}
