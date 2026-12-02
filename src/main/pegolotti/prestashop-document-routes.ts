import { sameSupplierOrigin } from './supplier-portal-http-request'

const documentControllers = {
  order: 'order-detail',
  invoice: 'pdf-invoice'
} as const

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
  return kind &&
    orderId &&
    /^[1-9]\d{0,11}$/.test(orderId) &&
    /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?index\.php$/i.test(url.pathname)
    ? { kind, orderId, url }
    : null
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
