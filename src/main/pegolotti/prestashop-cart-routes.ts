import { sameSupplierOrigin } from './supplier-portal-http-request'

const numberShape = /^(?:0|[1-9]\d{0,12})$/
const productRoute = /^\/(?:[A-Za-z0-9_-]+\/)*([1-9]\d{0,12})-[A-Za-z0-9_-]+\.html$/i
const lineParameters = new Set([
  'update',
  'delete',
  'id_product',
  'id_product_attribute',
  'id_customization',
  'token'
])

export function prestaShopInteger(value: unknown): number | null {
  return (typeof value === 'number' || typeof value === 'string') && numberShape.test(String(value))
    ? Number(value)
    : null
}

export function prestaShopToken(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9_-]{16,160}$/i.test(value)
}

export function prestaShopProductPath(
  value: string,
  origin: string,
  productId?: number
): string | null {
  const url = sameSupplierOrigin(value, origin)
  if (!url || url.search || url.hash) {
    return null
  }
  const match = productRoute.exec(url.pathname)
  return match && (productId === undefined || Number(match[1]) === productId) ? url.pathname : null
}

export function prestaShopCartWriteUrl(value: string, origin: string, path: string): URL | null {
  const url = sameSupplierOrigin(value, origin)
  if (!url || url.pathname !== path || url.hash) {
    return null
  }
  if (!url.search) {
    return url
  }
  const parameters = url.searchParams
  const keys = [...parameters.keys()]
  const action = parameters.get('update') ?? parameters.get('delete')
  const product = prestaShopInteger(parameters.get('id_product'))
  const variant = prestaShopInteger(parameters.get('id_product_attribute') ?? 0)
  const customization = prestaShopInteger(parameters.get('id_customization') ?? 0)
  return new Set(keys).size === keys.length &&
    keys.every((name) => lineParameters.has(name)) &&
    Number(parameters.has('update')) + Number(parameters.has('delete')) === 1 &&
    action === '1' &&
    product !== null &&
    product > 0 &&
    variant !== null &&
    customization !== null &&
    (!parameters.has('token') || prestaShopToken(parameters.get('token')))
    ? url
    : null
}

export function prestaShopCartReadUrl(value: string, origin: string, path: string): URL | null {
  const url = sameSupplierOrigin(value, origin)
  return url &&
    url.pathname === path &&
    !url.hash &&
    (!url.search || (url.searchParams.size === 1 && url.searchParams.get('action') === 'show'))
    ? url
    : null
}
