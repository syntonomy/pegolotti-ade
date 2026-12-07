import type { Element, Root } from 'hast'
import { isPrestaShopCategoryPath } from '../../shared/pegolotti-connector-routes'
import {
  prestaShopReadAnchor,
  readPrestaShopCataloguePagination
} from './prestashop-catalogue-pagination'
import { readPrestaShopPageData } from './prestashop-page-data'
import { prestaShopCartReadUrl } from './prestashop-cart-routes'
import { connectorObservedPath, isConnectorReadPath } from './connector-portal-route-policy'
import { sameSupplierOrigin } from './supplier-portal-origin'
import { attribute, elements, hasClass } from './supplier-html'

const supportedPages = new Set(['index', 'category', 'product', 'my-account', 'history', 'cart'])
const productFields = [
  'id_product',
  'id_product_attribute',
  'reference',
  'name',
  'price',
  'price_amount',
  'price_tax_exc',
  'quantity',
  'available_for_order',
  'allow_oosp',
  'minimal_quantity',
  'quantity_wanted',
  'url'
] as const

export function describePrestaShopPortal(document: Root, source: URL) {
  const state = readPrestaShopPageData(document)
  if (!state) {
    return null
  }
  const [body] = elements(document, (element) => element.tagName === 'body')
  const pageName = body && attribute(body, 'id')
  const page = pageName && supportedPages.has(pageName) ? pageName : null
  const browsing = new Map<string, Element>()
  const urls = state.urls
  const pages = urls && typeof urls === 'object' && 'pages' in urls ? urls.pages : undefined
  const cart = pages && typeof pages === 'object' && 'cart' in pages ? pages.cart : undefined
  const cartUrl = typeof cart === 'string' ? sameSupplierOrigin(cart, source.origin) : null
  const cartPath = cartUrl && connectorObservedPath(cartUrl.pathname, source.href)
  let cartReadPath: string | undefined
  if (
    cartUrl &&
    cartPath &&
    isConnectorReadPath(cartPath) &&
    prestaShopCartReadUrl(cartUrl.href, source.origin, cartPath)
  ) {
    for (const anchor of elements(document, (node) => node.tagName === 'a')) {
      const link = prestaShopReadAnchor(anchor, source)
      const target = link && prestaShopCartReadUrl(link.href, source.origin, cartPath)
      if (target) {
        browsing.set(target.pathname + target.search, anchor)
        if (!cartReadPath || target.searchParams.get('action') === 'show') {
          cartReadPath = target.pathname + target.search
        }
      }
    }
  }
  const menus = elements(
    document,
    (node) =>
      ['top-menu', 'home_categories'].includes(attribute(node, 'id') ?? '') ||
      hasClass(node, 'block-categories')
  )
  for (const menu of menus) {
    for (const anchor of elements(menu, (node) => node.tagName === 'a')) {
      const target = prestaShopReadAnchor(anchor, source)
      if (target && !target.hash && !target.search && isPrestaShopCategoryPath(target.pathname)) {
        browsing.set(target.pathname, anchor)
      }
    }
  }
  const pagination =
    page === 'category' && isPrestaShopCategoryPath(source.pathname)
      ? readPrestaShopCataloguePagination(document, source)
      : undefined
  const nextCataloguePath = pagination?.next
    ? `${pagination.next.url.pathname}${pagination.next.url.search}`
    : undefined
  if (nextCataloguePath && pagination?.next) {
    browsing.set(nextCataloguePath, pagination.next.anchor)
  }
  const [product] = elements(document, (node) => attribute(node, 'id') === 'product-details')
  const safeTypes: Partial<Record<(typeof productFields)[number], string>> = {}
  const json = product && attribute(product, 'data-product')
  if (json && json.length <= 256_000) {
    try {
      const parsed: unknown = JSON.parse(json)
      if (parsed && typeof parsed === 'object') {
        for (const field of productFields) {
          const value = Object.getOwnPropertyDescriptor(parsed, field)?.value
          if (['string', 'number', 'boolean'].includes(typeof value)) {
            safeTypes[field] = typeof value
          }
        }
      }
    } catch {
      // An invalid embedded product record is left unobserved.
    }
  }
  const customer = state.customer
  const accountMarker = Boolean(
    customer &&
    typeof customer === 'object' &&
    'is_logged' in customer &&
    customer.is_logged === true &&
    'email' in customer &&
    typeof customer.email === 'string' &&
    customer.email.includes('@')
  )
  return {
    evidence: {
      page,
      accountMarker,
      ...(cartReadPath && { cartReadPath }),
      ...(nextCataloguePath && { nextCataloguePath }),
      ...(pagination?.incomplete && { paginationIncomplete: true }),
      ...(Object.keys(safeTypes).length && { productFields: safeTypes })
    },
    browsing
  }
}
