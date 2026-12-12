import { expect, it } from 'vitest'
import { readProductReviewSupplierScope } from './restaurant-product-review-supplier-scope'

it('compares against the imported catalogue of a held supplier the restaurant buys from', async () => {
  const scope = await readProductReviewSupplierScope(
    {
      liveSupplierIds: () => ['metro'],
      restaurantStore: {
        productReview: {
          historicalSuppliers: async () => ['metro', 'bullays', 'promocash'],
          cataloguedSuppliers: async () => ['bullays', 'promocash', 'transgourmet']
        }
      }
    },
    (supplier) => supplier !== 'promocash'
  )
  expect(scope).toEqual({
    localSuppliers: ['bullays', 'metro'],
    activeSuppliers: ['metro'],
    catalogueSuppliers: ['metro', 'bullays']
  })
})
