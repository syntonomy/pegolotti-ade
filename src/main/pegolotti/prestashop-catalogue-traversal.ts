import { isPrestaShopCategoryPath } from '../../shared/pegolotti-connector-routes'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { describeConnectorPortalDocument } from './connector-portal-evidence'
import { declarativeCatalogue } from './declarative-supplier-payloads'
import {
  parseConnectorHtml,
  readConnectorResponse,
  requireSupplierResponse
} from './declarative-supplier-response'
import { SupplierPortalContractError, SupplierPortalHttpError } from './supplier-failure-log'
import { SupplierLoginRequired, type SupplierCataloguePage } from './supplier-adapter'
import { readPrestaShopProtectedPage } from './prestashop-supplier-documents'
import { projectConnectorResponse } from './declarative-supplier-projection'
import type { ConnectorProgramReadCache } from './connector-program-read-cache'

type PrestaCatalogueManifest = PegolottiDeclarativeSupplierManifest & {
  prestashopCatalogue: NonNullable<PegolottiDeclarativeSupplierManifest['prestashopCatalogue']>
}
type PortalReader = Parameters<typeof readConnectorResponse>[0]
type CategoryReader = PortalReader & { authorizeCatalogueCategory?: (path: string) => void }

export async function readPrestaShopReadOnlyCatalogue(
  transport: PortalReader,
  manifest: PegolottiDeclarativeSupplierManifest,
  accountKey: string,
  authorizeCategory: (path: string) => void,
  cursor: string | null = null
): Promise<SupplierCataloguePage> {
  const catalogue = manifest.prestashopCatalogue
  if (manifest.mode !== 'catalogue-read-only' || !manifest.prestashopAccount || !catalogue) {
    throw new SupplierPortalContractError('Ce catalogue natif ne fait pas partie du contrat.')
  }
  const login = new URL(manifest.loginPath, manifest.origin)
  const index = new URL(catalogue.indexPath, manifest.origin)
  const { document } = await readPrestaShopProtectedPage(
    (path, accept) => transport.read(path, accept),
    index,
    login,
    accountKey
  )
  const { prestaBrowsePaths } = describeConnectorPortalDocument(document, index)
  if (
    catalogue.categoryPaths[0] !== manifest.routes.catalogue ||
    !catalogue.categoryPaths.every((path) => prestaBrowsePaths.has(path))
  ) {
    throw new SupplierPortalContractError(
      'La catégorie ne figure pas dans l’index PrestaShop authentifié.'
    )
  }
  const complete = manifest.catalogueCoverage === 'complete'
  const target = new URL(
    complete ? cataloguePosition(cursor, catalogue.categoryPaths).path : manifest.routes.catalogue,
    manifest.origin
  )
  authorizeCategory(target.pathname + target.search)
  if (complete) {
    const page = await readPrestaShopCategoryCatalogue(
      {
        onProgramFailure: transport.onProgramFailure,
        read: async (path, accept) => {
          const response = await transport.read(path, accept)
          const protectedResponse = response.clone()
          Object.defineProperties(protectedResponse, {
            url: { value: response.url },
            redirected: { value: response.redirected }
          })
          await readPrestaShopProtectedPage(
            async () => protectedResponse,
            new URL(path, manifest.origin),
            login,
            accountKey
          )
          return response
        },
        readJson: (path) => transport.readJson(path)
      },
      { ...manifest, prestashopCatalogue: catalogue },
      cursor
    )
    const missingPrices = page.products.some(
      ({ amountCents, taxBasis }) =>
        typeof amountCents !== 'number' ||
        !Number.isSafeInteger(amountCents) ||
        amountCents < 0 ||
        (taxBasis !== 'HT' && taxBasis !== 'TTC')
    )
    return {
      ...page,
      ...(missingPrices &&
        !page.incomplete && {
          incomplete: true,
          partialReason: 'missing-details'
        })
    }
  }
  const category = await readPrestaShopProtectedPage(
    (path, accept) => transport.read(path, accept),
    target,
    login,
    accountKey
  )
  const projection = manifest.responses?.catalogue
  const page =
    projection &&
    declarativeCatalogue.safeParse(projectConnectorResponse(category.document, projection))
  if (!page || !page.success) {
    throw new SupplierPortalContractError(
      'La réponse du portail ne respecte pas le contrat Pegolotti.'
    )
  }
  return { ...page.data, nextCursor: null, incomplete: true, partialReason: 'portal-limit' }
}

export function hasPrestaShopCategoryCatalogue(manifest: PegolottiDeclarativeSupplierManifest) {
  return Boolean(
    manifest.prestashopCatalogue ||
    ((manifest.prestashopDocuments || manifest.prestashopCart) &&
      isPrestaShopCategoryPath(manifest.routes.catalogue))
  )
}

function cataloguePosition(cursor: string | null, categoryPaths: readonly string[]) {
  const discovered = /^\+([1-9]\d{0,3}):(\/.+)$/.exec(cursor ?? '')
  if (discovered) {
    const root = discovered[2]!
    if (!isPrestaShopCategoryPath(root)) {
      throw new SupplierPortalContractError('Le point de reprise du catalogue est invalide.')
    }
    const page = Number(discovered[1])
    return { category: null, root, path: page === 1 ? root : `${root}?page=${page}` }
  }
  const position = /^(0|[1-9]\d{0,2}):([1-9]\d{0,3})$/.exec(cursor ?? '0:1')
  const category = Number(position?.[1])
  const page = Number(position?.[2])
  const root = categoryPaths[category]
  if (!root) {
    throw new SupplierPortalContractError('Le point de reprise du catalogue est invalide.')
  }
  return { category, root, path: page === 1 ? root : `${root}?page=${page}` }
}

async function readMenuCategories(
  transport: PortalReader,
  manifest: PrestaCatalogueManifest
): Promise<string[] | null> {
  const { indexPath } = manifest.prestashopCatalogue
  const index = new URL(indexPath, manifest.origin)
  const response = await transport.read(indexPath)
  if (response.status === 404) {
    return null
  }
  requireSupplierResponse(response, new URL(manifest.loginPath, manifest.origin))
  if (
    response.redirected ||
    response.url !== index.href ||
    !/^text\/html\b/i.test(response.headers.get('content-type') ?? '')
  ) {
    return null
  }
  const document = parseConnectorHtml(await response.text())
  const { prestaBrowsePaths } = describeConnectorPortalDocument(document, index)
  return [...prestaBrowsePaths].filter(isPrestaShopCategoryPath)
}

async function readCategory(
  transport: PortalReader,
  manifest: PrestaCatalogueManifest,
  root: string,
  path: string,
  readCache?: ConnectorProgramReadCache
): Promise<SupplierCataloguePage> {
  try {
    return await readConnectorResponse(
      transport,
      manifest,
      'catalogue',
      path,
      declarativeCatalogue,
      readCache
    )
  } catch (error) {
    if (error instanceof SupplierLoginRequired) {
      throw error
    }
    const menu = await readMenuCategories(transport, manifest).catch(() => null)
    if (menu && !menu.includes(root)) {
      return { products: [], nextCursor: null }
    }
    if (
      error instanceof SupplierPortalContractError ||
      (error instanceof SupplierPortalHttpError && error.status === 404)
    ) {
      return {
        products: [],
        nextCursor: null,
        incomplete: true,
        partialReason: 'unrecognized-format'
      }
    }
    throw error
  }
}

// Categories added to the portal menu after the connector was written are read after its own list.
export async function readPrestaShopCategoryCatalogue(
  transport: CategoryReader,
  manifest: PrestaCatalogueManifest,
  cursor: string | null,
  readCache?: ConnectorProgramReadCache
): Promise<SupplierCataloguePage> {
  const { categoryPaths } = manifest.prestashopCatalogue
  const position = cataloguePosition(cursor, categoryPaths)
  const discover = Boolean(transport.authorizeCatalogueCategory)
  if (position.category === null) {
    if (!transport.authorizeCatalogueCategory) {
      throw new SupplierPortalContractError('Le point de reprise du catalogue est invalide.')
    }
    transport.authorizeCatalogueCategory(position.root)
  }
  const page = await readCategory(
    transport,
    position.category === null
      ? {
          ...manifest,
          prestashopCatalogue: {
            ...manifest.prestashopCatalogue,
            categoryPaths: [...categoryPaths, position.root]
          }
        }
      : manifest,
    position.root,
    position.path,
    readCache
  )
  let nextCursor: string | null = null
  let menu: string[] | null = null
  if (page.nextCursor) {
    nextCursor =
      position.category === null
        ? `+${page.nextCursor}:${position.root}`
        : `${position.category}:${page.nextCursor}`
  } else if (position.category !== null && position.category + 1 < categoryPaths.length) {
    nextCursor = `${position.category + 1}:1`
  } else {
    menu = await readMenuCategories(transport, manifest)
    const added = (menu ?? []).filter((path) => !categoryPaths.includes(path)).sort()
    const next =
      discover && added.find((path) => position.category !== null || path > position.root)
    nextCursor = next ? `+1:${next}` : null
  }
  if (cursor === null && nextCursor !== null) {
    menu = await readMenuCategories(transport, manifest)
  }
  const covered =
    (cursor !== null && nextCursor !== null) ||
    (menu !== null &&
      (discover ||
        (menu.length === categoryPaths.length &&
          categoryPaths.every((path) => menu!.includes(path)))))
  return {
    ...page,
    nextCursor,
    ...(page.incomplete || !covered
      ? { incomplete: true, partialReason: page.partialReason ?? 'portal-limit' }
      : {})
  }
}
