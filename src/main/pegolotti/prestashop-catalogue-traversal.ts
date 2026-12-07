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
import type { SupplierCataloguePage } from './supplier-adapter'
import { readPrestaShopProtectedPage } from './prestashop-supplier-documents'
import { projectConnectorResponse } from './declarative-supplier-projection'

type PrestaCatalogueManifest = PegolottiDeclarativeSupplierManifest & {
  prestashopCatalogue: NonNullable<PegolottiDeclarativeSupplierManifest['prestashopCatalogue']>
}
type PortalReader = Parameters<typeof readConnectorResponse>[0]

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
  const position = /^(0|[1-9]\d{0,2}):([1-9]\d{0,3})$/.exec(cursor ?? '0:1')
  const category = Number(position?.[1])
  const page = Number(position?.[2])
  const root = categoryPaths[category]
  if (!root) {
    throw new SupplierPortalContractError('Le point de reprise du catalogue est invalide.')
  }
  return { category, path: page === 1 ? root : `${root}?page=${page}` }
}

async function coversObservedCategories(
  transport: PortalReader,
  manifest: PrestaCatalogueManifest
) {
  const { indexPath, categoryPaths } = manifest.prestashopCatalogue
  const index = new URL(indexPath, manifest.origin)
  const response = await transport.read(indexPath)
  if (response.status === 404) {
    return false
  }
  requireSupplierResponse(response, new URL(manifest.loginPath, manifest.origin))
  if (
    response.redirected ||
    response.url !== index.href ||
    !/^text\/html\b/i.test(response.headers.get('content-type') ?? '')
  ) {
    return false
  }
  const document = parseConnectorHtml(await response.text())
  const { prestaBrowsePaths } = describeConnectorPortalDocument(document, index)
  const observed = [...prestaBrowsePaths].filter(isPrestaShopCategoryPath)
  return (
    observed.length === categoryPaths.length &&
    categoryPaths.every((path) => prestaBrowsePaths.has(path))
  )
}

async function readCategory(
  transport: PortalReader,
  manifest: PrestaCatalogueManifest,
  path: string
): Promise<SupplierCataloguePage> {
  try {
    return await readConnectorResponse(transport, manifest, 'catalogue', path, declarativeCatalogue)
  } catch (error) {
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

export async function readPrestaShopCategoryCatalogue(
  transport: PortalReader,
  manifest: PrestaCatalogueManifest,
  cursor: string | null
): Promise<SupplierCataloguePage> {
  const { categoryPaths } = manifest.prestashopCatalogue
  const position = cataloguePosition(cursor, categoryPaths)
  const page = await readCategory(transport, manifest, position.path)
  const nextCursor = page.nextCursor
    ? `${position.category}:${page.nextCursor}`
    : position.category + 1 < categoryPaths.length
      ? `${position.category + 1}:1`
      : null
  const covered =
    (cursor !== null && nextCursor !== null) ||
    (await coversObservedCategories(transport, manifest))
  return {
    ...page,
    nextCursor,
    ...(page.incomplete || !covered
      ? { incomplete: true, partialReason: page.partialReason ?? 'portal-limit' }
      : {})
  }
}
