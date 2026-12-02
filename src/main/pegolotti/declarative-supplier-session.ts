import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { isConnectorReadPath } from './connector-portal-route-policy'
import { declarativeSupplierReference } from './declarative-supplier-payloads'
import { prestaShopDocumentLink, prestaShopHistoryPage } from './prestashop-document-routes'
import {
  prestaShopCartReadUrl,
  prestaShopCartWriteUrl,
  prestaShopProductPath
} from './prestashop-cart-routes'
import {
  allowDeclarativeCatalogueResource,
  readDeclarativeSupplierCataloguePreview
} from './declarative-supplier-catalogue-preview'
import {
  createSupplierCataloguePreview,
  readSupplierPortalDom,
  type SupplierPortalPreview
} from './supplier-catalogue-preview'
import {
  sameSupplierOrigin,
  SupplierPortalSession,
  type SupplierPortalPolicy
} from './supplier-portal-session'

function declarativePortalPolicy(
  id: PegolottiLiveSupplierId,
  manifest: PegolottiDeclarativeSupplierManifest
): SupplierPortalPolicy {
  const { origin, name, loginPath, routes } = manifest
  const writes = Object.values(manifest.cartWrites ?? {}).filter((operation) => operation != null)
  const formPaths = new Set(
    writes.filter(({ encoding }) => encoding === 'form').map(({ path }) => path)
  )
  const catalogueCursor = manifest.queryParameters?.catalogueCursor ?? 'cursor'
  const invoiceId = manifest.queryParameters?.invoiceId ?? 'id'
  const invoiceList = manifest.invoiceImport?.mode === 'manual' ? undefined : routes.invoices
  const invoicePdf = manifest.invoiceImport?.mode === 'manual' ? undefined : routes.invoicePdf
  const paths = new Set([routes.account, routes.catalogue, routes.orders, invoiceList, routes.cart])
  const catalogue = manifest.prestashopCatalogue
  const categoryPaths = new Set(catalogue?.categoryPaths)
  return {
    origin,
    name,
    partition: id,
    loginUrl: new URL(loginPath, origin).href,
    jsonPostPaths: manifest.prestashopCart
      ? []
      : manifest.cartWrites
        ? writes.filter(({ encoding }) => encoding === 'json').map(({ path }) => path)
        : [routes.cartMutation],
    cartFollowGetRedirects: false,
    cartUrl(value) {
      if (manifest.prestashopCart) {
        return prestaShopCartWriteUrl(value, origin, routes.cart)
      }
      const url = sameSupplierOrigin(value, origin)
      return url && !url.search && !url.hash && formPaths.has(url.pathname) ? url : null
    },
    readUrl(value) {
      const url = sameSupplierOrigin(value, origin)
      if (!url || url.hash) {
        return null
      }
      if (catalogue) {
        if (url.pathname === catalogue.indexPath) {
          return !url.search && isConnectorReadPath(url.pathname) ? url : null
        }
        if (categoryPaths.has(url.pathname)) {
          return !url.search || /^\?page=[1-9]\d{0,3}$/.test(url.search) ? url : null
        }
      }
      if (manifest.prestashopDocuments) {
        if (prestaShopHistoryPage(url, routes.orders) !== null) {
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
        (prestaShopProductPath(url.href, origin) ||
          prestaShopCartReadUrl(url.href, origin, routes.cart))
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

export class DeclarativeSupplierSession extends SupplierPortalSession {
  constructor(
    profileId: string,
    id: PegolottiLiveSupplierId,
    private readonly manifest: PegolottiDeclarativeSupplierManifest
  ) {
    super(profileId, declarativePortalPolicy(id, manifest))
  }

  async openCataloguePreview(
    accountKey: string,
    signal?: AbortSignal
  ): Promise<SupplierPortalPreview> {
    const preview = this.manifest.portalPreview
    if (preview?.kind !== 'html') {
      throw new Error(`L’aperçu du portail ${this.manifest.name} est indisponible.`)
    }
    const url = new URL(preview.path, this.manifest.origin).href
    const page = await this.openReadOnlyPage(url, allowDeclarativeCatalogueResource, signal)
    return createSupplierCataloguePreview(
      page,
      {
        url,
        supplierName: this.manifest.name,
        readCatalogue: async (contents) =>
          readDeclarativeSupplierCataloguePreview(
            await readSupplierPortalDom(contents),
            this.manifest,
            accountKey
          )
      },
      signal
    )
  }
}

export function createDeclarativeSupplierSession(
  profileId: string,
  id: PegolottiLiveSupplierId,
  manifest: PegolottiDeclarativeSupplierManifest
): DeclarativeSupplierSession {
  return new DeclarativeSupplierSession(profileId, id, manifest)
}
