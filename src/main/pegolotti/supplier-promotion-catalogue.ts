import type {
  SupplierCataloguePage,
  SupplierCatalogueProduct,
  SupplierPromotionCollection
} from './supplier-adapter'

export const SUPPLIER_PROMOTION_PAGE_LIMIT = 200
export const SUPPLIER_PROMOTION_PRODUCT_LIMIT = 20_000

export function createSupplierPromotionCatalogue(
  declaredCoverage: SupplierPromotionCollection['coverage']
) {
  const observed = new Map<string, SupplierCatalogueProduct>()
  const conflicts = new Set<string>()
  let complete = declaredCoverage === 'listed'

  return {
    observe(page: SupplierCataloguePage): void {
      if (page.incomplete || page.missingProducts) {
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
        if (!previous && observed.size >= SUPPLIER_PROMOTION_PRODUCT_LIMIT) {
          complete = false
          continue
        }
        observed.set(product.id, product)
      }
    },
    result(terminal: boolean): SupplierPromotionCollection {
      const certain = [...observed.values()].filter(({ id }) => !conflicts.has(id))
      return {
        products: certain.filter(({ promotion }) => promotion === 'active'),
        coverage: complete && terminal && observed.size > 0 ? 'listed' : 'partial',
        observedRegularIds: certain
          .filter(({ promotion }) => promotion === 'inactive')
          .map(({ id }) => id)
      }
    }
  }
}
