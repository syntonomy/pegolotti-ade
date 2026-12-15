import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import {
  anyConnectorProgramReadUrl,
  connectorManifestReadOrigin
} from './connector-program-read-route'
import { connectorRouteOrigin } from '../../shared/pegolotti-connector-linked-site'
import { canRetryDeclarativeSupplierRead } from './declarative-supplier-read-retry'
import { isConnectorReadPath } from './connector-portal-route-policy'
import { declarativeSupplierReference } from './declarative-supplier-payloads'
import { requireDeclarativeSupplierRoute } from './declarative-supplier-route'
import { prestaShopDocumentLink, prestaShopHistoryPage } from './prestashop-document-routes'
import {
  prestaShopCartReadUrl,
  prestaShopCartWriteUrl,
  prestaShopProductPath
} from './prestashop-cart-routes'
import { sameSupplierOrigin } from './supplier-portal-origin'
import type { SupplierPortalPolicy } from './supplier-portal-browser-policy'

export function createDeclarativeSupplierPortalPolicy(
  id: PegolottiLiveSupplierId,
  manifest: PegolottiDeclarativeSupplierManifest,
  observedCataloguePaths: ReadonlySet<string>,
  discoveredCategoryPaths: ReadonlySet<string> = new Set()
): SupplierPortalPolicy {
  const policy = createPolicy(id, manifest, observedCataloguePaths, discoveredCategoryPaths)
  const linked = manifest.linkedOrigins
  return linked ? { ...policy, navigationOrigins: linked, linkedOrigins: linked } : policy
}

function createPolicy(
  id: PegolottiLiveSupplierId,
  manifest: PegolottiDeclarativeSupplierManifest,
  observedCataloguePaths: ReadonlySet<string>,
  discoveredCategoryPaths: ReadonlySet<string>
): SupplierPortalPolicy {
  const { origin, name, loginPath, routes } = manifest
  if (manifest.mode === 'catalogue-read-only') {
    return {
      origin,
      retryReadUrl: (url) => canRetryDeclarativeSupplierRead(manifest, url),
      name,
      partition: id,
      loginUrl: new URL(loginPath, origin).href,
      loginRedirectUrl: new URL(loginPath, origin).href,
      jsonPostPaths: [],
      readUrl(value) {
        const programmed = anyConnectorProgramReadUrl(manifest, value)
        if (programmed) {
          return programmed
        }
        const url = sameSupplierOrigin(value, origin)
        const path = url?.pathname
        const native = manifest.prestashopAccount && manifest.prestashopCatalogue
        return url &&
          !url.hash &&
          (native
            ? (!url.search &&
                (path === routes.account || path === native.indexPath) &&
                isConnectorReadPath(path)) ||
              observedCataloguePaths.has(url.pathname + url.search)
            : !url.search &&
              isConnectorReadPath(url.pathname) &&
              [routes.account, routes.catalogue].includes(url.pathname))
          ? url
          : null
      }
    }
  }
  const cart = requireDeclarativeSupplierRoute(manifest, 'cart')
  const orders = requireDeclarativeSupplierRoute(manifest, 'orders')
  const cartMutation = requireDeclarativeSupplierRoute(manifest, 'cartMutation')
  const writes = Object.values(manifest.cartWrites ?? {}).filter((operation) => operation != null)
  const formPaths = new Set(
    writes.filter(({ encoding }) => encoding === 'form').map(({ path }) => path)
  )
  const catalogueCursor = manifest.queryParameters?.catalogueCursor ?? 'cursor'
  const invoiceId = manifest.queryParameters?.invoiceId ?? 'id'
  const invoiceList = manifest.invoiceImport?.mode === 'manual' ? undefined : routes.invoices
  const invoicePdf = manifest.invoiceImport?.mode === 'manual' ? undefined : routes.invoicePdf
  const cartOrigin = connectorRouteOrigin(manifest, 'cart')
  // Route addresses keyed by the origin serving them, so a linked shop answers only its own routes.
  const paths = new Set([
    connectorRouteOrigin(manifest, 'account') + routes.account,
    connectorRouteOrigin(manifest, 'catalogue') + routes.catalogue,
    connectorRouteOrigin(manifest, 'orders') + orders,
    ...(invoiceList ? [origin + invoiceList] : []),
    cartOrigin + cart
  ])
  const catalogueAddress = connectorRouteOrigin(manifest, 'catalogue') + routes.catalogue
  const catalogue = manifest.prestashopCatalogue
  const categoryPaths = new Set(catalogue?.categoryPaths)
  return {
    origin,
    retryReadUrl: (url) => canRetryDeclarativeSupplierRead(manifest, url),
    name,
    partition: id,
    loginUrl: new URL(loginPath, origin).href,
    loginRedirectUrl: new URL(loginPath, origin).href,
    jsonPostPaths: manifest.prestashopCart
      ? []
      : manifest.cartWrites
        ? writes.filter(({ encoding }) => encoding === 'json').map(({ path }) => path)
        : [cartMutation],
    cartFollowGetRedirects: false,
    cartOrigin,
    cartUrl(value) {
      if (manifest.prestashopCart) {
        return prestaShopCartWriteUrl(value, origin, cart)
      }
      const url = sameSupplierOrigin(value, cartOrigin)
      return url && !url.search && !url.hash && formPaths.has(url.pathname) ? url : null
    },
    readUrl(value) {
      const programmed = anyConnectorProgramReadUrl(manifest, value)
      if (programmed) {
        return programmed
      }
      const url = connectorManifestReadOrigin(manifest, value)
      if (!url || url.hash) {
        return null
      }
      const address = url.origin + url.pathname
      const cursor =
        address === catalogueAddress &&
        url.searchParams.size === 1 &&
        Boolean(url.searchParams.get(catalogueCursor))
      if (url.origin !== origin) {
        return (!url.search && paths.has(address)) || cursor ? url : null
      }
      if (catalogue) {
        if (url.pathname === catalogue.indexPath) {
          return !url.search && isConnectorReadPath(url.pathname) ? url : null
        }
        if (categoryPaths.has(url.pathname) || discoveredCategoryPaths.has(url.pathname)) {
          return !url.search || /^\?page=[1-9]\d{0,3}$/.test(url.search) ? url : null
        }
      }
      if (manifest.prestashopDocuments) {
        if (prestaShopHistoryPage(url, orders) !== null) {
          return url
        }
        const documentLink = prestaShopDocumentLink(url.href, new URL(origin))
        if (
          documentLink?.kind === 'order' ||
          (documentLink?.kind === 'invoice' && manifest.invoiceImport?.mode === 'portal')
        ) {
          return url
        }
        if (
          url.pathname === loginPath &&
          (!url.search || (url.searchParams.size === 1 && url.searchParams.has('back')))
        ) {
          return url
        }
      }
      if (
        manifest.prestashopCart &&
        (prestaShopProductPath(url.href, origin) || prestaShopCartReadUrl(url.href, origin, cart))
      ) {
        return url
      }
      if (url.pathname === invoicePdf) {
        return url.searchParams.size === 1 && url.searchParams.get(invoiceId) ? url : null
      }
      const quote = manifest.dispatchOffer
      if (quote && url.pathname === quote.path) {
        return url.searchParams.size === 1 &&
          declarativeSupplierReference.safeParse(url.searchParams.get(quote.referenceParameter))
            .success
          ? url
          : null
      }
      if (address === catalogueAddress && url.search) {
        return cursor ? url : null
      }
      return paths.has(address) && !url.search ? url : null
    }
  }
}
