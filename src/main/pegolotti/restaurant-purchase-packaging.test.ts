import { expect, it } from 'vitest'
import { catalogueStorePackQuantity } from './restaurant-purchase-packaging'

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
