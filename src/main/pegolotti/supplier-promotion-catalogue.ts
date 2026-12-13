import type {
  SupplierAdapter,
  SupplierCataloguePage,
  SupplierCatalogueProduct,
  SupplierPromotionCollection
} from './supplier-adapter'
import type { SupplierCatalogueProducts } from './supplier-commerce'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { isPegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { SupplierPromotions } from './supplier-promotions'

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

export async function restoreSupplierPromotionCatalogue(
  observed: ReturnType<typeof createSupplierPromotionCatalogue>,
  products: Pick<SupplierCatalogueProducts, 'scanProducts'>,
  supplierId: PegolottiLiveSupplierId,
  scanId: string,
  sourceVersion: number,
  accountKey: string,
  assertCurrent: () => void | Promise<void>
): Promise<void> {
  let offset = 0
  while (offset < SUPPLIER_PROMOTION_PRODUCT_LIMIT) {
    await assertCurrent()
    const page = await products.scanProducts(supplierId, scanId, sourceVersion, accountKey, offset)
    await assertCurrent()
    if (!page) {
      throw new Error('Le compte ou le relevé des promotions a changé.')
    }
    observed.observe({ products: page.products, nextCursor: null })
    if (page.nextOffset === null) {
      return
    }
    offset = page.nextOffset
  }
  observed.observe({ products: [], nextCursor: null, incomplete: true })
}

export async function recoverSupplierCataloguePromotions(
  supplier: SupplierAdapter,
  products: Pick<SupplierCatalogueProducts, 'importProgress' | 'scanProducts'>,
  promotions: Pick<SupplierPromotions['observations'], 'receipt' | 'record'> | undefined,
  boundAccount:
    | ((id: PegolottiLiveSupplierId) => string | undefined | Promise<string | undefined>)
    | undefined,
  adapter: (id: PegolottiLiveSupplierId) => SupplierAdapter,
  isActive: (() => boolean) | undefined,
  onChange?: (id: PegolottiLiveSupplierId) => void
): Promise<boolean> {
  const { id, cataloguePromotionCoverage } = supplier
  if (
    !isPegolottiLiveSupplierId(id) ||
    !cataloguePromotionCoverage ||
    !promotions ||
    !boundAccount ||
    supplier.connectorArchived
  ) {
    return false
  }
  const current = () =>
    (!isActive || isActive()) && !supplier.connectorArchived && adapter(id) === supplier
  if (!current()) {
    return false
  }
  const sourceVersion = supplier.catalogueSourceVersion ?? 0
  const progress = await products.importProgress(id, supplier, false)
  const scanId = progress.runId
  if (progress.status !== 'complete' || !scanId || (await promotions.receipt(id, scanId))) {
    return false
  }
  const accountKey = await boundAccount(id)
  if (!accountKey) {
    return false
  }
  const assertCurrent = () => {
    if (!current() || (supplier.catalogueSourceVersion ?? 0) !== sourceVersion) {
      throw new Error('Le contexte des promotions a changé.')
    }
  }
  const observed = createSupplierPromotionCatalogue(cataloguePromotionCoverage)
  await restoreSupplierPromotionCatalogue(
    observed,
    products,
    id,
    scanId,
    sourceVersion,
    accountKey,
    assertCurrent
  )
  assertCurrent()
  if ((await boundAccount(id)) !== accountKey) {
    return false
  }
  assertCurrent()
  await promotions.record(id, scanId, observed.result(true), undefined, {
    sourceVersion,
    accountKey
  })
  onChange?.(id)
  return true
}
