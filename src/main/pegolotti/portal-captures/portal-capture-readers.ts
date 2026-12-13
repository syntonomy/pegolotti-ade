import type { Root } from 'hast'
import { readEasyCmdAccount } from '../easycmd-catalogue-reader'
import { readEasyCmdOrderLines } from '../easycmd-order-detail'
import { parseOdooCatalogue } from '../odoo-catalogue'
import { frontendAccount, type OdooWebsitePortal } from '../odoo-html'
import { parseOdooProduct } from '../odoo-product'
import { readPrestaShopCataloguePagination } from '../prestashop-catalogue-pagination'
import { parsePrestaShopHistory } from '../prestashop-order-document'
import { describePrestaShopPortal } from '../prestashop-portal-observation'
import { describePrestaShopProduct } from '../prestashop-product-observation'
import { parseHtml } from '../supplier-html'

/** The pure page readers a real capture is replayed through, by the page it shows. */
export const portalCaptureReaders = {
  'prestashop-portal': (root: Root, url: URL) => describePrestaShopPortal(root, url),
  'prestashop-product': (root: Root, url: URL) => describePrestaShopProduct(root, url, true),
  'prestashop-catalogue-pagination': (root: Root, url: URL) =>
    readPrestaShopCataloguePagination(root, url),
  'prestashop-order-history': (root: Root, url: URL) =>
    parsePrestaShopHistory(root, url, url.pathname),
  'easycmd-account': (root: Root, url: URL) => readEasyCmdAccount(root, url.origin),
  'easycmd-order-lines': (root: Root) => readEasyCmdOrderLines(root),
  'odoo-account': (root: Root) => frontendAccount(root),
  'odoo-catalogue': (root: Root, url: URL) => parseOdooCatalogue(root, 1, odooPortal(url)),
  'odoo-product': (root: Root, url: URL) => parseOdooProduct(root, url, odooPortal(url))
} as const

export type PortalCaptureReader = keyof typeof portalCaptureReaders

export function isPortalCaptureReader(value: unknown): value is PortalCaptureReader {
  return typeof value === 'string' && Object.hasOwn(portalCaptureReaders, value)
}

function odooPortal(url: URL): OdooWebsitePortal {
  return {
    origin: url.origin,
    name: url.hostname,
    routes: {
      account: '/my',
      login: '/web/login',
      catalogue: '/shop',
      invoices: '/my/invoices',
      cart: '/shop/cart',
      cartAdd: '/shop/cart/add',
      cartUpdate: '/shop/cart/update',
      variant: '/website_sale/get_combination_info'
    }
  }
}

function plain(_key: string, value: unknown): unknown {
  if (value instanceof URL) {
    return value.href
  }
  if (value instanceof Map) {
    return Object.fromEntries(value)
  }
  if (value instanceof Set) {
    return [...value]
  }
  return value
}

/** Runs one reader on a capture; a thrown reader error is part of what the capture records. */
export function readPortalCapture(reader: PortalCaptureReader, html: string, url: string): unknown {
  const source = new URL(url)
  try {
    const result: unknown = portalCaptureReaders[reader](parseHtml(html), source)
    const plainResult: unknown = JSON.parse(JSON.stringify(result ?? null, plain))
    return plainResult
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}
