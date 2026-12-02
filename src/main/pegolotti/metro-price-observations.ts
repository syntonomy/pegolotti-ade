import { createHash } from 'node:crypto'
import type { SupplierCatalogueProduct, SupplierPrice } from './supplier-adapter'

export function metroPriceObservations(
  products: readonly SupplierCatalogueProduct[],
  store: string
): SupplierPrice[] {
  const prices = new Map<string, SupplierPrice>()
  for (const product of products) {
    if (
      product.amountCents == null ||
      !product.taxBasis ||
      !product.packaging ||
      product.availability === 'unavailable'
    ) {
      continue
    }
    const scope = ['Mode de vente METRO', 'Mode de retrait METRO'].map(
      (field) => product.attributes?.find(({ name }) => name === field)?.value ?? null
    )
    const context = scope.some((value) => value !== null)
      ? `-${createHash('sha256').update(JSON.stringify(scope)).digest('hex').slice(0, 12)}`
      : ''
    const reference = `Halle ${store} · ${product.id}${context}`
    if (!prices.has(reference)) {
      prices.set(reference, {
        reference,
        name: product.name,
        unit: product.packaging,
        amountCents: product.amountCents,
        taxBasis: product.taxBasis,
        sourceUrl: product.sourceUrl,
        variant: product.variant,
        packaging: product.packaging,
        promotion: product.promotion,
        category: product.category
      })
    }
  }
  return [...prices.values()]
}
