import { setTimeout as delay } from 'node:timers/promises'
import type {
  SupplierCataloguePage,
  SupplierCatalogueProduct,
  SupplierPromotionCollection
} from './supplier-adapter'
import { SupplierPaginationError } from './supplier-failure-log'

const maxPages = 20
const pageSpacingMs = 750

export async function collectDeclarativePromotions(
  readPage: (cursor: string | null) => Promise<SupplierCataloguePage>,
  coverage: SupplierPromotionCollection['coverage'],
  signal: AbortSignal
): Promise<SupplierPromotionCollection> {
  const observed = new Map<string, SupplierCatalogueProduct>()
  const conflicts = new Set<string>()
  const visited = new Set<string>()
  let complete = coverage === 'listed'
  let cursor: string | null = null
  for (let pageNumber = 0; pageNumber < maxPages; pageNumber += 1) {
    signal.throwIfAborted()
    const page = await readPage(cursor)
    signal.throwIfAborted()
    if (page.incomplete || page.missingProducts || page.products.length === 0) {
      complete = false
    }
    for (const product of page.products) {
      if (product.promotion !== 'active' && product.promotion !== 'inactive') {
        complete = false
        continue
      }
      const previous = observed.get(product.id)
      if (previous && previous.promotion !== product.promotion) {
        conflicts.add(product.id)
        complete = false
      }
      observed.set(product.id, product)
    }
    cursor = page.nextCursor
    if (cursor === null) {
      break
    }
    if (visited.has(cursor)) {
      throw new SupplierPaginationError('Le portail répète la même page de promotions.')
    }
    visited.add(cursor)
    if (pageNumber + 1 < maxPages) {
      await delay(pageSpacingMs, undefined, { signal })
    }
  }

  const certain = [...observed.values()].filter(({ id }) => !conflicts.has(id))
  return {
    products: certain.filter(({ promotion }) => promotion === 'active'),
    coverage: complete && cursor === null ? 'listed' : 'partial',
    observedRegularIds: certain
      .filter(({ promotion }) => promotion === 'inactive')
      .map(({ id }) => id)
  }
}
