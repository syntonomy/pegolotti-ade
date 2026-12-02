import type {
  PegolottiLiveSupplierId,
  PegolottiPrice,
  PegolottiSupplierId
} from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import type { SupplierDispatchOffer } from './supplier-adapter'
import type { SupplierCommerce } from './supplier-commerce'
import { readCurrentPrice, readSupplierId } from './supplier-snapshot'

export function foldCatalogueText(value: unknown): string {
  return String(value).normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr')
}

export function commercialCatalogueCategory(value: string | null | undefined): string | undefined {
  const category = value?.trim()
  return category && category.length <= 150 ? category : undefined
}

export function supplierCommercialCategories(
  commerce: Pick<SupplierCommerce, 'list'>,
  supplierId: PegolottiLiveSupplierId
): string[] {
  const page = commerce.list(supplierId, '', 0, 1, undefined, {})
  const categories = (page.facets?.categories ?? []).map(commercialCatalogueCategory)
  return [...new Set(categories.filter((category) => category !== undefined))]
}

export function commercialCategoriesForOffers(
  commerce: Pick<SupplierCommerce, 'list'>,
  offers: readonly SupplierDispatchOffer[]
): Record<string, string[]> {
  const suppliers = [...new Set(offers.map(({ product }) => product.supplierId))]
  return Object.fromEntries(
    suppliers.map((supplierId) => [supplierId, supplierCommercialCategories(commerce, supplierId)])
  )
}

export function readSupplierCatalogue(
  db: Database,
  ids: readonly PegolottiSupplierId[],
  supplierId: PegolottiSupplierId,
  query: string,
  limit: number
): { total: number; prices: PegolottiPrice[] } {
  readSupplierId(supplierId, ids)
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('Nombre de résultats catalogue demandé invalide.')
  }
  db.function('fold_catalogue_text', foldCatalogueText)
  // A profile binds each supplier to one verified account; the primary key scopes this lookup.
  const rows = db
    .prepare(`
      SELECT supplierId, reference, name, unit, amountCents, previousAmountCents, observedAt,
        taxBasis, sourceUrl, variant, packaging, promotion, category, count(*) OVER () AS total
      FROM prices WHERE supplierId = ? AND instr(fold_catalogue_text(
        reference || ' ' || name || ' ' || coalesce(variant, '') || ' ' ||
        coalesce(packaging, '') || ' ' || coalesce(category, '')
      ), ?) > 0
      ORDER BY reference LIMIT ?
    `)
    .all(supplierId, foldCatalogueText(query.trim()), limit)
  return {
    total: Number(rows[0]?.total ?? 0),
    prices: rows.map((row) => readCurrentPrice(row, ids))
  }
}
