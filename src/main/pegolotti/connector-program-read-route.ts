import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import {
  connectorProgramRoles,
  type ConnectorProgramRole
} from '../../shared/pegolotti-connector-program'
import { isConnectorReadPath } from './connector-portal-route-policy'
import { sameSupplierOrigin } from './supplier-portal-origin'
import { isPrestaShopCategoryPath } from '../../shared/pegolotti-connector-routes'
import { prestaShopProductPath } from './prestashop-cart-routes'

function matchesProgramPath(path: string, value: string, maximumIdentifierLength: number): boolean {
  const expected = path.split('/')
  const observed = value.split('/')
  return (
    expected.length === observed.length &&
    expected.every((segment, index) =>
      segment.startsWith(':')
        ? (observed[index]?.length ?? 0) <= maximumIdentifierLength &&
          /^[A-Za-z0-9][A-Za-z0-9._~-]*$/.test(observed[index] ?? '')
        : segment === observed[index]
    )
  )
}

function basePaths(manifest: PegolottiDeclarativeSupplierManifest, role: ConnectorProgramRole) {
  const { routes } = manifest
  switch (role) {
    case 'catalogue':
      return [routes.catalogue, ...(manifest.prestashopCatalogue?.categoryPaths ?? [])]
    case 'offer':
      return [manifest.dispatchOffer?.path]
    case 'cartChange':
      return [routes.cart]
    case 'orderConditions':
      return [
        routes.cart,
        manifest.checkout?.state === 'supported' ? manifest.checkout.reviewPath : undefined
      ]
    case 'account':
    case 'cart':
    case 'invoices':
    case 'orders':
      return [routes[role]]
  }
}

export function connectorProgramReadUrl(
  manifest: PegolottiDeclarativeSupplierManifest,
  role: ConnectorProgramRole,
  value: string
): URL | null {
  const url = sameSupplierOrigin(value, manifest.origin)
  if (!url || url.hash || url.href.length > 2000) {
    return null
  }
  const catalogue = role === 'catalogue' ? manifest.prestashopCatalogue : undefined
  if (catalogue && url.pathname === catalogue.indexPath) {
    return !url.search && isConnectorReadPath(url.pathname) ? url : null
  }
  if (catalogue?.categoryPaths.includes(url.pathname)) {
    return isPrestaShopCategoryPath(url.pathname) &&
      (!url.search ||
        (url.searchParams.size === 1 && /^[1-9]\d{0,3}$/.test(url.searchParams.get('page') ?? '')))
      ? url
      : null
  }
  const checkout =
    role === 'orderConditions' &&
    manifest.checkout?.state === 'supported' &&
    url.pathname === manifest.checkout.reviewPath &&
    !url.search
  const nativeProduct = Boolean(
    catalogue &&
    !url.search &&
    url.pathname.length <= 240 &&
    prestaShopProductPath(url.href, manifest.origin) &&
    isConnectorReadPath(url.pathname.slice(0, url.pathname.lastIndexOf('/') + 1))
  )
  if (!checkout && !nativeProduct && !isConnectorReadPath(url.pathname)) {
    return null
  }
  const parameters = [...url.searchParams]
  if (new Set(parameters.map(([key]) => key)).size !== parameters.length) {
    return null
  }
  const program = manifest.programs?.[role]
  const declared = program?.reads?.some(
    ({ path, queryParameters = {} }) =>
      matchesProgramPath(path, url.pathname, nativeProduct ? 240 : 160) &&
      parameters.length === Object.keys(queryParameters).length &&
      parameters.every(
        ([key, value]) =>
          Object.hasOwn(queryParameters, key) &&
          (queryParameters[key] === null
            ? /^[^\p{Cc}\p{Cf}]{0,240}$/u.test(value)
            : queryParameters[key] === value) &&
          !/^(?:add|delete|remove|update|submit|confirm|payment|purchase)$/i.test(key) &&
          ((key !== 'controller' && key !== 'action') || isConnectorReadPath(`/${value}`))
      )
  )
  const query =
    role === 'catalogue'
      ? (manifest.queryParameters?.catalogueCursor ?? 'cursor')
      : role === 'offer'
        ? manifest.dispatchOffer?.referenceParameter
        : undefined
  const base =
    basePaths(manifest, role).includes(url.pathname) &&
    (!parameters.length ||
      (parameters.length === 1 &&
        ((query && parameters[0]?.[0] === query && (parameters[0]?.[1].length ?? 0) <= 240) ||
          (['cart', 'cartChange', 'orderConditions'].includes(role) &&
            url.searchParams.get('action') === 'show'))))
  if (!declared && (!base || nativeProduct)) {
    return null
  }
  if (
    manifest.prestashopCart &&
    ['cart', 'cartChange', 'orderConditions'].includes(role) &&
    url.pathname === manifest.routes.cart &&
    !url.search
  ) {
    url.searchParams.set('action', 'show')
  }
  return url
}

export function anyConnectorProgramReadUrl(
  manifest: PegolottiDeclarativeSupplierManifest,
  value: string
) {
  let allowed: URL | null = null
  for (const role of connectorProgramRoles) {
    if (!manifest.programs?.[role]) {
      continue
    }
    const url = connectorProgramReadUrl(manifest, role, value)
    if (url) {
      if (url.searchParams.get('action') === 'show') {
        return url
      }
      allowed ??= url
    }
  }
  return allowed
}
