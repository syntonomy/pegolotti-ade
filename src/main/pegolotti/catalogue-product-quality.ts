import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiCatalogueQualityIssue } from '../../shared/pegolotti-catalogue-quality'
import { cataloguePackQuantities } from './catalogue-pack-quantity'

const number = (value: number) => String(Math.round(value * 1000000) / 1000000).replace('.', ',')
const unitLabel = (unit: string) => (unit === 'piece' ? 'pièces' : unit)

export function qualifyCatalogueProduct<T extends PegolottiCatalogueProduct>(product: T): T {
  const issues = catalogueProductQualityIssues(product)
  return { ...product, qualityIssues: issues.length ? issues : undefined }
}

export function catalogueProductQualityIssues(
  product: PegolottiCatalogueProduct
): PegolottiCatalogueQualityIssue[] {
  const analysis = cataloguePackQuantities(product)
  if (analysis.conflict) {
    const [quantity, other] = analysis.conflict
    return [
      {
        code: 'pack-quantity-conflict',
        sources: analysis.sources,
        calculation: `${number(quantity.pieces)} × ${number(quantity.perPiece)} ${unitLabel(quantity.unit)} = ${number(quantity.amount)} ${unitLabel(quantity.unit)} ; autre quantité publiée : ${number(other.amount)} ${unitLabel(other.unit)}.`
      }
    ]
  }
  const quantity = analysis.quantity
  if (!quantity) {
    return []
  }
  const prices = [
    ...(product.amountCents != null && product.priceBasis === 'pack' && product.taxBasis
      ? [
          {
            amountCents: product.amountCents,
            priceBasis: 'pack',
            taxBasis: product.taxBasis,
            fulfillment: product.fulfillment ?? null,
            sourceLabel: 'Prix de l’unité commandable'
          }
        ]
      : []),
    ...(product.prices ?? [])
  ]
  const issues: PegolottiCatalogueQualityIssue[] = []
  for (const pack of prices.filter((price) => price.priceBasis === 'pack')) {
    for (const reported of prices.filter(
      (price) =>
        price.priceBasis === quantity.unit || (price.priceBasis === 'unit' && quantity.pieces > 1)
    )) {
      if (
        !pack.taxBasis ||
        reported.taxBasis !== pack.taxBasis ||
        reported.fulfillment !== pack.fulfillment
      ) {
        continue
      }
      const denominator = reported.priceBasis === 'unit' ? quantity.pieces : quantity.amount
      const expected = pack.amountCents / denominator
      if (Math.abs(reported.amountCents - expected) <= 1) {
        continue
      }
      const unit = reported.priceBasis === 'unit' ? 'pièce' : unitLabel(quantity.unit)
      issues.push({
        code: 'unit-price-conflict',
        sources: [
          ...analysis.sources,
          {
            name: pack.sourceLabel ?? 'Prix de l’unité commandable',
            value: `${number(pack.amountCents / 100)} € ${pack.taxBasis}`
          },
          {
            name: reported.sourceLabel ?? 'Prix rapporté',
            value: `${number(reported.amountCents / 100)} € ${reported.taxBasis}/${unit}`
          }
        ],
        calculation: `${number(pack.amountCents / 100)} € ÷ ${number(denominator)} ${unit} = ${number(expected / 100)} €/${unit} ; prix rapporté publié : ${number(reported.amountCents / 100)} €/${unit}.`
      })
    }
  }
  return issues.filter(
    (issue, index) => issues.findIndex((entry) => entry.calculation === issue.calculation) === index
  )
}
