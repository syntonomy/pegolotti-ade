import type { SupplierCatalogueProduct } from './supplier-adapter'

const originAttribute = 'Origine'
const trailingOrigin = /\s*\b(?:pays\s+d['’]\s*)?(?:origine|provenance)\s*:\s*(.*)$/iu

/** Portal readers that run past the packaging field leave the product origin in it. */
export function separatePackagingOrigin<T extends SupplierCatalogueProduct>(product: T): T {
  const match = product.packaging ? trailingOrigin.exec(product.packaging) : null
  if (!match || !product.packaging) {
    return product
  }
  const packaging = product.packaging.slice(0, match.index).trim() || null
  const origin = match[1]!.trim()
  const attributes = product.attributes ?? []
  const keepOrigin =
    origin && attributes.length < 60 && !attributes.some(({ name }) => /origine/iu.test(name))
  return {
    ...product,
    packaging,
    ...(keepOrigin && { attributes: [...attributes, { name: originAttribute, value: origin }] })
  }
}
