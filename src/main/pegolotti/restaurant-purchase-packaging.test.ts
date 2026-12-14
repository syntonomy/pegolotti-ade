import { expect, it } from 'vitest'
import { catalogueStorePackQuantity } from './restaurant-purchase-packaging'
import { readPegolottiCatalogueProduct } from './product-measurements'

it('leaves automatic pack normalization unknown when the published format disagrees with packaging', () => {
  expect(
    catalogueStorePackQuantity(
      {
        supplierId: 'bullays',
        id: 'sauce',
        name: 'Sauce',
        observedAt: '2026-12-08T10:00:00Z',
        format: '12 kg',
        packaging: '5 sachets de 2 kg',
        unit: 'colis'
      },
      'kg'
    )
  ).toBeNull()
})

it.each(['12 Bouteilles / Carton', '12 bouteilles de 950 ml'])(
  'keeps sale quantity unknown for %s when contextual prices do not establish the orderable unit',
  (packaging) => {
    const product = readPegolottiCatalogueProduct(
      JSON.stringify({
        supplierId: 'bullays',
        id: 'sauce',
        name: 'Sauce 950 ml',
        observedAt: '2026-12-08T10:00:00Z',
        format: '950 ml',
        packaging,
        unit: null,
        amountCents: 449,
        taxBasis: 'HT',
        priceBasis: 'pack',
        availability: 'available',
        prices: [{ fulfillment: 'delivery', amountCents: 449, taxBasis: 'HT', priceBasis: 'pack' }]
      })
    )
    expect(catalogueStorePackQuantity(product, 'l')).toBeNull()
    expect(product).toMatchObject({ amountCents: 449, availability: 'available' })
    expect(product.qualityIssues).toBeUndefined()
  }
)

it('counts the pieces printed in the title of a single-piece seller pack', () => {
  expect(
    catalogueStorePackQuantity(
      {
        supplierId: 'connector-0123456789abcdef',
        id: 'gobelets',
        name: 'Gobelet carton 20 cl x 50',
        observedAt: '2026-12-08T10:00:00Z',
        packaging: '1 pièce',
        unit: null
      },
      'piece'
    )
  ).toBe(50)
})
