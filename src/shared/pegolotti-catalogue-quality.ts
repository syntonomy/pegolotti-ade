export type PegolottiCatalogueQualityIssue = {
  code: 'pack-quantity-conflict' | 'unit-price-conflict'
  sources: { name: string; value: string }[]
  calculation: string
}
