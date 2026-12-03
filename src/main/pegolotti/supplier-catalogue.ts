import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { SupplierDispatchOffer } from './supplier-adapter'
import type { SupplierCommerce } from './supplier-commerce'

export function foldCatalogueText(value: unknown): string {
  return String(value).normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr')
}

export function commercialCatalogueCategory(value: string | null | undefined): string | undefined {
  const category = value?.trim()
  return category && category.length <= 150 ? category : undefined
}

export async function supplierCommercialCategories(
  commerce: Pick<SupplierCommerce, 'list'>,
  supplierId: PegolottiLiveSupplierId
): Promise<string[]> {
  const page = await commerce.list(supplierId, '', 0, 1, undefined, {})
  const categories = (page.facets?.categories ?? []).map(commercialCatalogueCategory)
  return [...new Set(categories.filter((category) => category !== undefined))]
}

export async function commercialCategoriesForOffers(
  commerce: Pick<SupplierCommerce, 'list'>,
  offers: readonly SupplierDispatchOffer[]
): Promise<Record<string, string[]>> {
  const suppliers = [...new Set(offers.map(({ product }) => product.supplierId))]
  return Object.fromEntries(
    await Promise.all(
      suppliers.map(async (supplierId) => [
        supplierId,
        await supplierCommercialCategories(commerce, supplierId)
      ])
    )
  )
}
