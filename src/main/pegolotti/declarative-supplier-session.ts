import { createDeclarativeSupplierPortalPolicy } from './declarative-supplier-browser-policy'
import type {
  ConnectorProgramSessionOptions,
  ConnectorProgramFailureObserver
} from './connector-program-failure-observer'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { readSupplierRenderedNetwork } from './supplier-portal-rendered-network'
import { supplierObservationResourceUrl } from './supplier-portal-observation-data'
import { readPrestaShopReadOnlyCatalogue } from './prestashop-catalogue-traversal'
import { SupplierPortalContractError } from './supplier-failure-log'
import { isPrestaShopCategoryPath } from '../../shared/pegolotti-connector-routes'
import {
  allowDeclarativeCatalogueResource,
  readDeclarativeSupplierCataloguePreview
} from './declarative-supplier-catalogue-preview'
import {
  createSupplierCataloguePreview,
  readSupplierPortalDom,
  type SupplierPortalPreview
} from './supplier-catalogue-preview'
import { SupplierPortalSession } from './supplier-portal-session'
import { createDeclarativeLinkedOriginAccess } from './declarative-supplier-linked-origin'
import { connectorRouteOrigin } from '../../shared/pegolotti-connector-linked-site'

export class DeclarativeSupplierSession extends SupplierPortalSession {
  private readonly observedCataloguePaths: Set<string>
  private readonly discoveredCategoryPaths: Set<string>
  readonly onProgramFailure?: ConnectorProgramFailureObserver
  private readonly linked: ReturnType<typeof createDeclarativeLinkedOriginAccess>
  constructor(
    profileId: string,
    id: PegolottiLiveSupplierId,
    private readonly manifest: PegolottiDeclarativeSupplierManifest,
    options?: ConnectorProgramSessionOptions
  ) {
    const observedCataloguePaths = new Set<string>()
    const discoveredCategoryPaths = new Set<string>()
    super(
      profileId,
      createDeclarativeSupplierPortalPolicy(
        id,
        manifest,
        observedCataloguePaths,
        discoveredCategoryPaths
      ),
      options
    )
    this.observedCataloguePaths = observedCataloguePaths
    this.discoveredCategoryPaths = discoveredCategoryPaths
    this.onProgramFailure = options?.onProgramFailure
    this.linked = createDeclarativeLinkedOriginAccess({
      manifest,
      signal: this.lifetime.signal,
      usesNativeSession: this.usesNativeSession,
      restoreNativeSession: () => this.access.restoreNativeSession(),
      persistNativeSession: () => this.access.persistNativeSession(),
      followSignIn: (url) => this.followSignIn(url),
      probe: async (address) => {
        await (await super.read(address)).body?.cancel()
      }
    })
  }

  override read(path: string, accept?: string): Promise<Response> {
    return this.linked.read(path, () => super.read(path, accept))
  }

  override readRenderedDocument(path: string): Promise<string> {
    return this.linked.render(path, () => super.readRenderedDocument(path))
  }

  override postCart(path: string, form: URLSearchParams): Promise<Response> {
    return this.linked.write(this.cartOrigin(path), () => super.postCart(path, form))
  }

  override postJson(path: string, body: unknown): Promise<Response> {
    return this.linked.write(this.cartOrigin(path), () => super.postJson(path, body))
  }

  private cartOrigin(path: string): string | undefined {
    return URL.parse(path, connectorRouteOrigin(this.manifest, 'cartMutation'))?.origin
  }

  authorizeCatalogueCategory(path: string): void {
    if (
      this.manifest.mode === 'catalogue-read-only' ||
      !this.manifest.prestashopCatalogue ||
      !isPrestaShopCategoryPath(path)
    ) {
      throw new SupplierPortalContractError('Cette catégorie ne fait pas partie du contrat.')
    }
    this.discoveredCategoryPaths.add(path)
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
      | 'signInAutomatically'
      | 'persistSession'
      | 'usesNativeSession'
      | 'authorizeCatalogueCategory'
    >
  > & { onProgramFailure?: ConnectorProgramFailureObserver }
