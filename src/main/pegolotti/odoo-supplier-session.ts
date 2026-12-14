import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiOdooSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import type { OdooReadProfile } from './odoo-read-profile'
import {
  allowOdooCatalogueResource,
  createOdooCataloguePreview,
  type SupplierPortalPreview
} from './odoo-catalogue-preview'
import type { OdooWebsitePortal } from './odoo-html'
import { odooInvoiceReadUrl } from './odoo-invoice-url'
import {
  sameSupplierOrigin,
  SupplierPortalSession,
  type SupplierPortalPolicy
} from './supplier-portal-session'
import type { SupplierPortalSessionOptions } from './supplier-portal-session-options'

function odooDocumentUrl(url: URL, portal: OdooWebsitePortal): URL | null {
  const { routes } = portal
  const { pathname } = url
  const account = routes.account.replace(/\/home$/, '')
  if (pathname === routes.invoices || pathname.startsWith(`${routes.invoices}/`)) {
    return odooInvoiceReadUrl(url, routes.invoices)
  }
  if (url.search) {
    return null
  }
  if ([account, `${account}/home`, routes.cart, routes.catalogue].includes(pathname)) {
    return url
  }
  if (pathname.startsWith(`${routes.catalogue}/`)) {
    const suffix = pathname.slice(routes.catalogue.length)
    if (
      /^\/page\/[1-9]\d{0,3}$/.test(suffix) ||
      /^\/[a-z0-9]+(?:-[a-z0-9]+)*-[1-9]\d*$/.test(suffix)
    ) {
      return url
    }
  }
  return null
}

function odooReadUrl(value: string, portal: OdooWebsitePortal): URL | null {
  const url = sameSupplierOrigin(value, portal.origin)
  if (!url || url.hash) {
    return null
  }
  const { login } = portal.routes
  if (url.pathname !== login && url.pathname !== `${login}/totp`) {
    return odooDocumentUrl(url, portal)
  }
  const redirect = url.searchParams.get('redirect')
  const destination = redirect && sameSupplierOrigin(redirect, portal.origin)
  return !url.search ||
    (url.searchParams.size === 1 &&
      destination &&
      !destination.hash &&
      odooDocumentUrl(destination, portal))
    ? url
    : null
}

function portalPolicy(
  portal: OdooWebsitePortal,
  id: PegolottiLiveSupplierId
): SupplierPortalPolicy {
  const { origin, name, routes } = portal
  const query = new URLSearchParams({ redirect: routes.account })
  return {
    partition: id,
    name,
    origin,
    loginUrl: `${origin}${routes.login}?${query}`,
    readUrl: (value) => odooReadUrl(value, portal),
    // Document and catalogue pages are idempotent; the cart and sign-in pages are not retried.
    retryReadUrl: (url) =>
      url.pathname !== routes.cart &&
      url.pathname !== routes.login &&
      !url.pathname.startsWith(`${routes.login}/`) &&
      odooDocumentUrl(url, portal) !== null,
    jsonPostPaths: [routes.cartAdd, routes.cartUpdate, routes.variant]
  }
}

export class OdooSupplierSession extends SupplierPortalSession {
  constructor(
    profileId: string,
    id: PegolottiLiveSupplierId,
    private readonly storefront: OdooWebsitePortal,
    private readonly readProfile?: OdooReadProfile,
    options?: SupplierPortalSessionOptions
  ) {
    super(profileId, portalPolicy(storefront, id), options)
  }

  async openCataloguePreview(
    accountKey: string,
    signal?: AbortSignal
  ): Promise<SupplierPortalPreview> {
    const url = new URL(this.storefront.routes.catalogue, this.storefront.origin).href
    const page = await this.openReadOnlyPage(url, allowOdooCatalogueResource, signal)
    return createOdooCataloguePreview(page, this.storefront, accountKey, signal, this.readProfile)
  }
}

export function createOdooSupplierSession(
  profileId: string,
  id: PegolottiLiveSupplierId,
  manifest: PegolottiOdooSupplierManifest,
  options?: SupplierPortalSessionOptions
): OdooSupplierSession {
  return new OdooSupplierSession(profileId, id, manifest, undefined, options)
}
