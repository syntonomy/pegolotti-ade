import { foldCatalogueText } from './supplier-catalogue'

const ignoredProductTerms = new Set([
  'avec',
  'sans',
  'pour',
  'grand',
  'petit',
  'surgele',
  'surgeles',
  'portion',
  'pieces',
  'piece',
  'sachet',
  'carton',
  'colis',
  'barquette',
  'format',
  'coupe',
  'fine',
  'fines',
  'epaisse',
  'epaisses',
  'standard',
  'metro',
  'chef',
  'pro'
])

export function catalogueProductTerms(name: string, brand?: string | null): string[] {
  const label = foldCatalogueText(name)
  const withoutBrand = brand ? label.replace(foldCatalogueText(brand), '') : label
  const terms = withoutBrand.match(/\b[a-z]{4,}\b/g) ?? []
  return [
    ...new Set(
      terms.filter((term) => !ignoredProductTerms.has(term)).map((term) => term.replace(/s$/, ''))
    )
  ]
}
