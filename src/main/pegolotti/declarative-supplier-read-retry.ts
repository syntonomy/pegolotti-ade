import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import {
  connectorManifestReadOrigin,
  connectorProgramReadUrl
} from './connector-program-read-route'
import { isConnectorDocumentReadPath, isConnectorReadPath } from './connector-portal-route-policy'
import { prestaShopDocumentLink, prestaShopHistoryPage } from './prestashop-document-routes'
import { prestaShopProductPath } from './prestashop-cart-routes'

export function canRetryDeclarativeSupplierRead(
  manifest: PegolottiDeclarativeSupplierManifest,
  url: URL
): boolean {
  const { routes, checkout, prestashopCatalogue: catalogue } = manifest
  const programmed = () =>
    (['account', 'catalogue', 'orders', 'invoices', 'offer'] as const).some(
      (role) =>
        manifest.programs?.[role] && connectorProgramReadUrl(manifest, role, url.href) !== null
    )
  if (
    connectorManifestReadOrigin(manifest, url.href)?.origin !== url.origin ||
    url.hash ||
    /(?:^|[/._-])(?:new|nouveau|nouvelle|draft|brouillon|passercommande|selectclient|authentication|authorization)/i.test(
      url.pathname
    ) ||
    [
      manifest.loginPath,
      routes.cart,
      routes.cartMutation,
      ...(checkout?.state === 'supported' ? [checkout.cartPath, checkout.reviewPath] : [])
    ].includes(url.pathname) ||
    [...url.searchParams].some(
      ([key, value]) =>
        /^(?:action|controller)$/i.test(key) &&
        (/^auth/i.test(value) || !isConnectorDocumentReadPath(`/${value}`))
    )
  ) {
    return false
  }
  if (url.origin !== manifest.origin) {
    return programmed()
  }
  if (
    catalogue &&
    (url.pathname === catalogue.indexPath ||
      catalogue.categoryPaths.includes(url.pathname) ||
      (prestaShopProductPath(url.href, manifest.origin) &&
        isConnectorReadPath(url.pathname.slice(0, url.pathname.lastIndexOf('/') + 1))))
  ) {
    return true
  }
  if (!isConnectorDocumentReadPath(url.pathname)) {
    return false
  }
  if (
    [
      routes.account,
      routes.catalogue,
      routes.orders,
      routes.invoices,
      routes.invoicePdf,
      manifest.dispatchOffer?.path
    ].includes(url.pathname)
  ) {
    return true
  }
  if (
    manifest.prestashopDocuments &&
    ((routes.orders && prestaShopHistoryPage(url, routes.orders) !== null) ||
      prestaShopDocumentLink(url.href, new URL(manifest.origin)))
  ) {
    return true
  }
  return programmed()
}
