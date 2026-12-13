import { sameSupplierOrigin } from './supplier-portal-origin'

const documentControllers = {
  order: 'order-detail',
  invoice: 'pdf-invoice'
} as const
const documentPath = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?index\.php$/i

export type PrestaShopDocumentKind = keyof typeof documentControllers

export function prestaShopDocumentLink(value: string, base: URL) {
  const candidate = URL.parse(value, base)
  const url = candidate && sameSupplierOrigin(candidate.href, base.origin)
  if (!url || url.hash || url.searchParams.size !== 2) {
    return null
  }
  const orderId = url.searchParams.get('id_order')
  const controller = url.searchParams.get('controller')
  const kind =
    controller === documentControllers.order
      ? 'order'
      : controller === documentControllers.invoice
        ? 'invoice'
        : null
  return kind && orderId && /^[1-9]\d{0,11}$/.test(orderId) && documentPath.test(url.pathname)
    ? { kind, orderId, url }
    : null
}

export function prestaShopPublishedInvoiceLink(value: string, source: URL, orderId: string) {
  const candidate = URL.parse(value, source)
  const url = candidate && sameSupplierOrigin(candidate.href, source.origin)
  if (
    !url ||
    url.hash ||
    !documentPath.test(url.pathname) ||
    url.searchParams.size !== 1 ||
    url.searchParams.get('controller') !== documentControllers.invoice
  ) {
    return null
  }
  url.searchParams.set('id_order', orderId)
  const link = prestaShopDocumentLink(url.href, source)
  return link?.kind === 'invoice' && link.orderId === orderId ? link.url : null
}

export function prestaShopHistoryPage(url: URL, historyPath: string): number | null {
  if (url.pathname !== historyPath || url.hash) {
    return null
  }
  if (!url.search) {
    return 1
  }
  const page = url.searchParams.get('page')
  return url.searchParams.size === 1 && page && /^[1-9]\d{0,3}$/.test(page) ? Number(page) : null
}
