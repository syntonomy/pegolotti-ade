import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { anyConnectorProgramReadUrl } from './connector-program-read-route'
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
  const paths = new Set([routes.account, routes.catalogue, orders, invoiceList, cart])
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
    cartUrl(value) {
      if (manifest.prestashopCart) {
        return prestaShopCartWriteUrl(value, origin, cart)
      }
      const url = sameSupplierOrigin(value, origin)
      return url && !url.search && !url.hash && formPaths.has(url.pathname) ? url : null
    },
    readUrl(value) {
      const url = sameSupplierOrigin(value, origin)
      if (!url || url.hash) {
        return null
      }
      const programmed = anyConnectorProgramReadUrl(manifest, value)
      if (programmed) {
        return programmed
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
      if (url.pathname === routes.catalogue && url.search) {
        return url.searchParams.size === 1 && url.searchParams.get(catalogueCursor) ? url : null
      }
      return paths.has(url.pathname) && !url.search ? url : null
    }
  }
}
