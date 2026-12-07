import { anyConnectorProgramReadUrl } from './connector-program-read-route'
import type {
  ConnectorProgramSessionOptions,
  ConnectorProgramFailureObserver
} from './connector-program-failure-observer'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { isConnectorReadPath } from './connector-portal-route-policy'
import { declarativeSupplierReference } from './declarative-supplier-payloads'
import { readSupplierRenderedNetwork } from './supplier-portal-rendered-network'
import { supplierObservationResourceUrl } from './supplier-portal-observation-data'
import { requireDeclarativeSupplierRoute } from './declarative-supplier-route'
import { readPrestaShopReadOnlyCatalogue } from './prestashop-catalogue-traversal'
import { SupplierPortalContractError } from './supplier-failure-log'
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
  manifest: PegolottiDeclarativeSupplierManifest,
  observedCataloguePaths: ReadonlySet<string>
): SupplierPortalPolicy {
  const { origin, name, loginPath, routes } = manifest
  if (manifest.mode === 'catalogue-read-only') {
    return {
      origin,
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
        if (categoryPaths.has(url.pathname)) {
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

export class DeclarativeSupplierSession extends SupplierPortalSession {
  private readonly observedCataloguePaths: Set<string>
  readonly onProgramFailure?: ConnectorProgramFailureObserver
  constructor(
    profileId: string,
    id: PegolottiLiveSupplierId,
    private readonly manifest: PegolottiDeclarativeSupplierManifest,
    options?: ConnectorProgramSessionOptions
  ) {
    const observedCataloguePaths = new Set<string>()
    super(profileId, declarativePortalPolicy(id, manifest, observedCataloguePaths), options)
    this.observedCataloguePaths = observedCataloguePaths
    this.onProgramFailure = options?.onProgramFailure
  }

  async readPrestaShopCatalogue(accountKey: string, cursor: string | null = null) {
    this.observedCataloguePaths.clear()
    try {
      return await readPrestaShopReadOnlyCatalogue(
        this,
        this.manifest,
        accountKey,
        (path) => {
          this.lifetime.signal.throwIfAborted()
          const target = new URL(path, this.manifest.origin)
          const complete = this.manifest.catalogueCoverage === 'complete'
          const category = complete
            ? this.manifest.prestashopCatalogue?.categoryPaths.includes(target.pathname)
            : target.pathname === this.manifest.routes.catalogue
          if (
            target.origin !== this.manifest.origin ||
            target.hash ||
            !category ||
            (target.search && (!complete || !/^\?page=[1-9]\d{0,3}$/.test(target.search)))
          ) {
            throw new SupplierPortalContractError('Cette catégorie ne fait pas partie du contrat.')
          }
          this.observedCataloguePaths.add(target.pathname + target.search)
        },
        cursor
      )
    } finally {
      this.observedCataloguePaths.clear()
    }
  }

  readRenderedNetwork<T>(
    pagePath: string,
    responsePath: string,
    project: (value: unknown) => T
  ): Promise<T> {
    const declared = Object.values(this.manifest.renderedNetwork ?? {}).some(
      (read) => read.pagePath === pagePath && read.responsePath === responsePath
    )
    if (!declared || this.isBusy()) {
      return Promise.reject(new Error('supplier_rendered_read_unavailable'))
    }
    return readSupplierRenderedNetwork(
      this.manifest.origin,
      pagePath,
      responsePath,
      this.lifetime.signal,
      (url, signal, beforeOpen, assertCurrent) =>
        this.openReadOnlyPage(
          url,
          (value) => {
            try {
              assertCurrent()
              return (
                Boolean(supplierObservationResourceUrl(value.href)) ||
                /\.(?:m?js|css|woff2?|png|jpg|svg)$/i.test(value.pathname)
              )
            } catch {
              return false
            }
          },
          signal,
          { enableScripts: true },
          beforeOpen
        ),
      project
    )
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
  manifest: PegolottiDeclarativeSupplierManifest,
  options?: ConnectorProgramSessionOptions
): DeclarativeSupplierSession {
  return new DeclarativeSupplierSession(profileId, id, manifest, options)
}

export type DeclarativeSupplierTransport = Pick<
  DeclarativeSupplierSession,
  'openLogin' | 'readJson' | 'read' | 'postJson'
> &
  Partial<
    Pick<
      DeclarativeSupplierSession,
      | 'postCart'
      | 'openCataloguePreview'
      | 'openCheckout'
      | 'confirmLoginDestination'
      | 'readRenderedNetwork'
      | 'readPrestaShopCatalogue'
      | 'readRenderedDocument'
    >
  > & { onProgramFailure?: ConnectorProgramFailureObserver }
