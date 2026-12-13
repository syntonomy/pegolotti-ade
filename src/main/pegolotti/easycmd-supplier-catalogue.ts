import type { SupplierCataloguePage, SupplierCatalogueProduct } from './supplier-adapter'
import { SupplierPaginationError } from './supplier-failure-log'
import {
  easyCmdCataloguePaths,
  type createEasyCmdCatalogueReader,
  type EasyCmdArticle
} from './easycmd-catalogue-reader'

function toCatalogueProduct(
  article: EasyCmdArticle,
  sourceUrl: string,
  category: string
): SupplierCatalogueProduct {
  const amount = article.priceHt ?? article.priceTtc
  const cents = amount === null ? null : Math.round(amount * 100)
  const imageUrl = article.imageName
    ? new URL(`/content/images/articles/${encodeURIComponent(article.imageName)}`, sourceUrl).href
    : null
  return {
    id: article.id,
    name: article.label,
    reference: article.reference,
    description: article.description,
    sourceUrl,
    imageUrl,
    category,
    packaging: article.packaging,
    unit: article.unit,
    amountCents: Number.isSafeInteger(cents) ? cents : null,
    taxBasis: article.priceHt !== null ? 'HT' : article.priceTtc !== null ? 'TTC' : null,
    availability:
      article.inStock === null ? 'unknown' : article.inStock ? 'available' : 'unavailable',
    promotion: article.promotion === null ? null : article.promotion ? 'active' : 'inactive',
    ...(article.promotion && {
      promotionEvidence: {
        kind: 'supplier-listing',
        label: 'Promotion signalée dans le catalogue'
      }
    }),
    ...((article.barcode || article.lot !== null) && {
      attributes: [
        ...(article.barcode ? [{ name: 'Code-barres', value: article.barcode }] : []),
        ...(article.lot !== null
          ? [{ name: 'Conditionnement par', value: String(article.lot) }]
          : [])
      ]
    })
  }
}

function cursorPosition(cursor: string | null, ids: string[]): number {
  if (cursor === null) {
    return 0
  }
  const index = cursor.indexOf(':')
  const position = Number(cursor.slice(0, index))
  if (
    index < 1 ||
    cursor.slice(index + 1) !== ids.join(',') ||
    !Number.isInteger(position) ||
    position < 1 ||
    position >= ids.length
  ) {
    throw new SupplierPaginationError('Les familles du catalogue Easy CMD ont changé.')
  }
  return position
}

export function createEasyCmdSupplierCatalogue(
  origin: string,
  reader: ReturnType<typeof createEasyCmdCatalogueReader>
) {
  const sourceUrl = new URL(easyCmdCataloguePaths.preparation, origin).href
  return async (accountKey: string, cursor: string | null): Promise<SupplierCataloguePage> => {
    const families = (await reader.readFamilies(accountKey)).rows.sort(
      (left, right) => Number(left.id) - Number(right.id)
    )
    const familyIds = families.map(({ id }) => id)
    const position = cursorPosition(cursor, familyIds)
    const family = families[position]
    if (!family) {
      return { products: [], nextCursor: null }
    }
    const subfamilies = (await reader.readSubfamilies(family.id, accountKey)).rows
    const products = new Map<string, SupplierCatalogueProduct>()
    for (const group of subfamilies.length ? subfamilies : [family]) {
      const category = group.id === family.id ? family.label : `${family.label} / ${group.label}`
      for (const article of (await reader.readArticles(group.id, accountKey)).rows) {
        products.set(article.id, toCatalogueProduct(article, sourceUrl, category))
      }
    }
    return {
      products: [...products.values()],
      nextCursor: position + 1 < families.length ? `${position + 1}:${familyIds.join(',')}` : null
    }
  }
}
