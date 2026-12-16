import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import {
  connectorProgramRoles,
  type ConnectorProgramRole
} from '../../shared/pegolotti-connector-program'
import {
  isConnectorReadPath,
  isConnectorSideEffectPath,
  isConnectorSignInPath
} from './connector-portal-route-policy'
import { sameSupplierOrigin } from './supplier-portal-origin'
import { isPrestaShopCategoryPath } from '../../shared/pegolotti-connector-routes'
import {
  connectorRouteOrigin,
  type ConnectorLinkedRouteRole
} from '../../shared/pegolotti-connector-linked-site'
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

/** Base addresses of a role, each keyed by the origin its manifest route is served from. */
function baseAddresses(
  manifest: PegolottiDeclarativeSupplierManifest,
  role: ConnectorProgramRole
): string[] {
  const { routes, origin } = manifest
  const on = (route: ConnectorLinkedRouteRole, path: string | undefined) =>
    path === undefined ? [] : [connectorRouteOrigin(manifest, route) + path]
  switch (role) {
    case 'catalogue':
      return [
        ...on('catalogue', routes.catalogue),
        ...(manifest.prestashopCatalogue?.categoryPaths ?? []).map((path) => origin + path)
      ]
    case 'offer':
      return manifest.dispatchOffer ? [origin + manifest.dispatchOffer.path] : []
    case 'cartChange':
      return on('cart', routes.cart)
    case 'orderConditions':
      return [
        ...on('cart', routes.cart),
        ...(manifest.checkout?.state === 'supported' ? [origin + manifest.checkout.reviewPath] : [])
      ]
    case 'invoices':
      return routes.invoices ? [origin + routes.invoices] : []
    case 'account':
    case 'cart':
    case 'orders':
      return on(role, routes[role])
  }
}

/** Resolves bare paths on the primary origin; absolute addresses may name a declared linked shop. */
export function connectorManifestReadOrigin(
  manifest: Pick<PegolottiDeclarativeSupplierManifest, 'origin' | 'linkedOrigins'>,
  value: string
): URL | null {
  for (const origin of [manifest.origin, ...(manifest.linkedOrigins ?? [])]) {
    const url = sameSupplierOrigin(value, origin)
    if (url) {
      return url
    }
  }
  return null
}

export function connectorProgramReadUrl(
  manifest: PegolottiDeclarativeSupplierManifest,
  role: ConnectorProgramRole,
  value: string
): URL | null {
  const url = connectorManifestReadOrigin(manifest, value)
  if (!url || url.hash || url.href.length > 2000) {
    return null
  }
  // A linked shop is read only through its declared reads and the routes it serves.
  const linked = url.origin !== manifest.origin
  const catalogue = role === 'catalogue' && !linked ? manifest.prestashopCatalogue : undefined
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
    !linked &&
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
  // A delivered program reads any GET address it declares; only sign-in, write and validation names stay closed.
  if (
    !checkout &&
    !nativeProduct &&
    (isConnectorSignInPath(url.pathname) || isConnectorSideEffectPath(url.pathname))
  ) {
    return null
  }
  const parameters = [...url.searchParams]
  if (new Set(parameters.map(([key]) => key)).size !== parameters.length) {
    return null
  }
  const program = manifest.programs?.[role]
  const declared = program?.reads?.some(
    ({ path, origin = manifest.origin, queryParameters = {} }) =>
      origin === url.origin &&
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
    baseAddresses(manifest, role).includes(url.origin + url.pathname) &&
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
    !linked &&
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
