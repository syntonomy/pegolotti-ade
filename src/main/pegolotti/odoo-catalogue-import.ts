import { setTimeout as delay } from 'node:timers/promises'
import type { OdooReadProfile } from './odoo-read-profile'
import { parseOdooCatalogue } from './odoo-catalogue'
import { parseOdooProduct } from './odoo-product'
import {
  odooTransportPortal,
  readOdooCatalogueProductPage,
  readOdooPage,
  type OdooTransport
} from './odoo-portal-read'
import { odooCombination, odooCombinationCount, resolveOdooVariant } from './odoo-variants'
import type { SupplierCataloguePage, SupplierCatalogueProduct } from './supplier-adapter'
import type { SupplierCatalogueSourceStatus } from './supplier-catalogue-source-evidence'
import { SupplierPortalContractError, SupplierPortalHttpError } from './supplier-failure-log'

const requestsPerPage = 12
const requestSpacing = 250

function position(cursor: string | null): { page: number; offset: number; variantOffset: number } {
  if (cursor === null) {
    return { page: 1, offset: 0, variantOffset: 0 }
  }
  const match = /^([1-9]\d*):(\d+):(\d+)$/.exec(cursor)
  if (!match) {
    throw new Error('La reprise du catalogue est invalide.')
  }
  const [page, offset, variantOffset] = match.slice(1).map(Number)
  if (
    page === undefined ||
    offset === undefined ||
    variantOffset === undefined ||
    ![page, offset, variantOffset].every(Number.isSafeInteger)
  ) {
    throw new Error('La reprise du catalogue est invalide.')
  }
  return { page, offset, variantOffset }
}

export async function readOdooCataloguePage(
  transport: OdooTransport,
  accountKey: string,
  cursor: string | null,
  profile?: OdooReadProfile,
  sources?: SupplierCatalogueSourceStatus
): Promise<SupplierCataloguePage> {
  const { page, offset, variantOffset } = position(cursor)
  const portal = odooTransportPortal(transport)
  const { catalogue } = portal.routes
  const path = page === 1 ? catalogue : `${catalogue}/page/${page}`
  const offering = parseOdooCatalogue(
    await readOdooPage(transport, path, accountKey),
    page,
    portal,
    profile
  )
  if (!offering.recognized) {
    throw new SupplierPortalContractError(
      `La liste des produits ${portal.name} n’a pas été reconnue.`
    )
  }

  const products = new Map<string, SupplierCatalogueProduct>()
  let remaining = requestsPerPage
  let canReadSimpleStock = Boolean(transport.postJson)
  let incomplete = offering.unrecognizedProducts > 0 || offset > offering.products.length
  let missingProducts = 0
  const result = (nextCursor: string | null): SupplierCataloguePage => ({
    products: [...products.values()],
    nextCursor,
    incomplete,
    ...(missingProducts && { missingProducts })
  })
  for (let index = offset; index < offering.products.length; index++) {
    const url = offering.products[index]!
    const source = await sources?.check(url.href)
    if (source === 'wait') {
      incomplete = true
      continue
    }
    if (remaining === 0) {
      return result([page, index, 0].join(':'))
    }
    remaining--
    await delay(requestSpacing)
    const response = await readOdooCatalogueProductPage(transport, url, accountKey)
    if (response.kind === 'unavailable') {
      incomplete = true
      missingProducts += 1
      await sources?.unavailable(response.proof)
      continue
    }
    const detail = parseOdooProduct(response.root, url, portal)
    if (!detail || (source === 'retry' && !response.exactSource)) {
      incomplete = true
      continue
    }
    if (source === 'retry') {
      await sources?.available(url.href)
    }
    const { product, groups } = detail
    const combinationCount = odooCombinationCount(groups)
    if (detail.unsupportedOptions || !Number.isSafeInteger(combinationCount)) {
      products.set(product.id, product)
      incomplete = true
      continue
    }
    if (combinationCount === 1 && canReadSimpleStock) {
      if (remaining === 0) {
        return result([page, index, 0].join(':'))
      }
      remaining--
      await delay(requestSpacing)
      const observed = await resolveOdooVariant(
        transport,
        detail,
        odooCombination(groups, 0)
      ).catch((error: unknown) => {
        if (
          !(error instanceof SupplierPortalHttpError) ||
          ![403, 404, 405].includes(error.status)
        ) {
          throw error
        }
        canReadSimpleStock = false
        return null
      })
      const stockEvidence =
        observed?.product?.id === product.id ? observed.product.stockEvidence : undefined
      products.set(product.id, { ...product, ...(stockEvidence && { stockEvidence }) })
      continue
    }
    if (combinationCount === 1 || !transport.postJson) {
      products.set(product.id, product)
      incomplete ||= combinationCount !== 1
      continue
    }
    const start = index === offset ? variantOffset : 0
    if (start >= combinationCount) {
      incomplete = true
      continue
    }
    for (let combination = start; combination < combinationCount; combination++) {
      if (remaining === 0) {
        return result([page, index, combination].join(':'))
      }
      remaining--
      await delay(requestSpacing)
      const observed = await resolveOdooVariant(
        transport,
        detail,
        odooCombination(groups, combination)
      )
      if (observed.product) {
        products.set(observed.product.id, observed.product)
      }
      incomplete ||= observed.incomplete
    }
  }
  return result(offering.nextPath ? [page + 1, 0, 0].join(':') : null)
}
