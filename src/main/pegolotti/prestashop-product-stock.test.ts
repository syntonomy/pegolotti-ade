import { expect, it } from 'vitest'
import { readPrestaShopProductStock } from './prestashop-product-stock'

it('separates declared stock from the ability to order on PrestaShop', () => {
  expect(
    readPrestaShopProductStock({
      quantity: '-1386',
      available_for_order: '1',
      allow_oosp: true,
      availability: 'unavailable'
    })
  ).toEqual({
    availability: 'available',
    stockPacks: 100_000,
    stockEvidence: { reportedQuantity: -1386, orderAllowed: true, outOfStockOrderAllowed: true }
  })
  expect(
    readPrestaShopProductStock({ quantity: -3, available_for_order: 1, allow_oosp: '0' })
  ).toMatchObject({ availability: 'unavailable', stockPacks: 0 })
  expect(
    readPrestaShopProductStock({ quantity: 12, available_for_order: 0, allow_oosp: 'true' })
  ).toMatchObject({ availability: 'unavailable', stockPacks: 0 })
  expect(readPrestaShopProductStock({ quantity: -3, available_for_order: true })).toMatchObject({
    availability: 'unknown',
    stockPacks: null
  })
  expect(readPrestaShopProductStock({ quantity: '12', available_for_order: true })).toMatchObject({
    availability: 'available',
    stockPacks: 12
  })
  expect(
    readPrestaShopProductStock({
      quantity: 12,
      stock_quantity: 5,
      available_for_order: true,
      availability: 'available'
    })
  ).toMatchObject({ availability: 'unknown', stockPacks: null })
  expect(
    readPrestaShopProductStock({
      quantity: -3,
      available_for_order: true,
      allow_oosp: true,
      customization_required: '1'
    })
  ).toMatchObject({ availability: 'unavailable', stockPacks: 0 })
})
