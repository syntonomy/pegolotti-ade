import type { createEasyCmdCatalogueReader } from './easycmd-catalogue-reader'
import type { SupplierCatalogueProduct } from './supplier-adapter'

export async function freshEasyCmdCartArticle(
  reader: ReturnType<typeof createEasyCmdCatalogueReader>,
  account: string,
  product: SupplierCatalogueProduct
) {
  const families = (await reader.readFamilies(account)).rows.filter(
    ({ label }) => product.category === label || product.category?.startsWith(`${label} / `)
  )
  if (families.length !== 1) {
    throw new Error('La famille de cet article Easy CMD doit être actualisée.')
  }
  const family = families[0]!
  const subfamilies = (await reader.readSubfamilies(family.id, account)).rows
  const groups = (subfamilies.length ? subfamilies : [family]).filter(
    ({ id, label }) =>
      product.category === (id === family.id ? family.label : `${family.label} / ${label}`)
  )
  if (groups.length !== 1) {
    throw new Error('La sous-famille de cet article Easy CMD doit être actualisée.')
  }
  const article = (await reader.readArticles(groups[0]!.id, account)).rows.find(
    ({ id }) => id === product.id
  )
  if (
    !article ||
    article.inStock !== true ||
    article.priceHt === null ||
    article.lot === null ||
    article.lot <= 0 ||
    product.taxBasis !== 'HT' ||
    product.amountCents !== Math.round(article.priceHt * 100) ||
    (product.reference ?? null) !== article.reference ||
    product.name !== article.label ||
    (product.packaging ?? null) !== article.packaging ||
    (product.unit ?? null) !== article.unit
  ) {
    throw new Error(
      'Le prix, la référence ou le conditionnement Easy CMD a changé. Actualise le catalogue.'
    )
  }
  return article
}
