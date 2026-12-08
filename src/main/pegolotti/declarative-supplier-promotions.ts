import { setTimeout as delay } from 'node:timers/promises'
import type {
  SupplierCataloguePage,
  SupplierPromotionCollection,
  SupplierAdapter
} from './supplier-adapter'
import { SupplierPaginationError } from './supplier-failure-log'
import {
  createSupplierPromotionCatalogue,
  SUPPLIER_PROMOTION_PAGE_LIMIT
} from './supplier-promotion-catalogue'
import { waitForSupplierCataloguePage } from './supplier-catalogue-cadence'

const pageSpacingMs = 750

export async function collectDeclarativePromotions(
  readPage: (cursor: string | null) => Promise<SupplierCataloguePage>,
  coverage: SupplierPromotionCollection['coverage'],
  signal: AbortSignal,
  catalogue?: NonNullable<SupplierAdapter['catalogue']>
): Promise<SupplierPromotionCollection> {
  const observations = createSupplierPromotionCatalogue(coverage)
  const visited = new Set<string>()
  let cursor: string | null = null
  for (let pageNumber = 0; pageNumber < SUPPLIER_PROMOTION_PAGE_LIMIT; pageNumber += 1) {
    signal.throwIfAborted()
    const page = await readPage(cursor)
    signal.throwIfAborted()
    observations.observe(page)
    cursor = page.nextCursor
    if (cursor === null) {
      break
    }
    if (visited.has(cursor)) {
      throw new SupplierPaginationError('Le portail répète la même page de promotions.')
    }
    visited.add(cursor)
    if (pageNumber + 1 < SUPPLIER_PROMOTION_PAGE_LIMIT) {
      await (catalogue
        ? waitForSupplierCataloguePage(catalogue, signal)
        : delay(pageSpacingMs, undefined, { signal }))
    }
  }

  return observations.result(cursor === null)
}
