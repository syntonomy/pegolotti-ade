import {
  parsePrestaShopHistory,
  parsePrestaShopOrder,
  prestaShopOrderInvoiceLink
} from './prestashop-order-document'
import { readPrestaShopProtectedPage } from './prestashop-supplier-documents'
import { readSupplierPortalPdf } from './supplier-portal-pdf'
import { SupplierLoginRequired } from './supplier-adapter'

type DocumentStatus = 'verified' | 'unavailable' | 'not-observed'
const maxDocumentProbes = 3

export async function verifyObservedPrestaShopDocuments(
  read: (path: string, accept?: string) => Promise<Response>,
  accountUrl: URL,
  historyUrl: URL,
  isCurrent: () => boolean
) {
  const { account } = await readPrestaShopProtectedPage(read, accountUrl)
  const { document } = await readPrestaShopProtectedPage(read, historyUrl, undefined, account)
  const history = parsePrestaShopHistory(document, historyUrl, historyUrl.pathname)
  if (!isCurrent() || !history.recognized) {
    throw new Error('L’historique PrestaShop n’a pas été vérifié.')
  }
  let details: DocumentStatus = history.orders.length ? 'unavailable' : 'not-observed'
  let invoices: DocumentStatus = 'not-observed'
  const checkedInvoices = new Set<string>()
  async function checkInvoice(target: URL, status: DocumentStatus): Promise<DocumentStatus> {
    if (
      status === 'verified' ||
      checkedInvoices.has(target.href) ||
      checkedInvoices.size >= maxDocumentProbes
    ) {
      return status
    }
    if (!isCurrent()) {
      throw new Error('La session du portail a changé.')
    }
    checkedInvoices.add(target.href)
    const pdf = await read(target.href, 'application/pdf')
      .then((response) => readSupplierPortalPdf(response, target))
      .catch(() => null)
    return pdf ? 'verified' : 'unavailable'
  }
  for (const { invoice } of history.orders) {
    if (!invoice) {
      continue
    }
    invoices = await checkInvoice(invoice, invoices)
    if (invoices === 'verified' || checkedInvoices.size >= maxDocumentProbes) {
      break
    }
  }
  for (const summary of history.orders.slice(0, maxDocumentProbes)) {
    let invoice = summary.invoice
    try {
      const detail = await readPrestaShopProtectedPage(read, summary.detail, undefined, account)
      if (parsePrestaShopOrder(detail.document, summary).detailsStatus === 'available') {
        details = 'verified'
      }
      invoice ??= prestaShopOrderInvoiceLink(detail.document, summary.detail, summary.orderId)
    } catch (error) {
      if (error instanceof SupplierLoginRequired) {
        throw error
      }
      // A verified history may contain individual details that are unavailable.
    }
    if (invoice) {
      invoices = await checkInvoice(invoice, invoices)
    }
    if (!isCurrent()) {
      throw new Error('La session du portail a changé.')
    }
    if (details === 'verified' && invoices === 'verified') {
      break
    }
  }
  await readPrestaShopProtectedPage(read, accountUrl, undefined, account)
  if (!isCurrent()) {
    throw new Error('La session du portail a changé.')
  }
  return {
    accountPath: accountUrl.pathname,
    historyPath: historyUrl.pathname,
    orderCount: history.orders.length,
    details,
    invoices,
    pagination: Boolean(history.nextPath),
    incomplete: history.incomplete
  }
}
