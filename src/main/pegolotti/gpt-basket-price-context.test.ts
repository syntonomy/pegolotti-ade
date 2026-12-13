import { expect, it } from 'vitest'
import type { SupplierDispatchOffer } from './supplier-adapter'
import { readCurrentDispatchOffer } from './gpt-basket-offer-evidence'

const fact: SupplierDispatchOffer = {
  product: {
    supplierId: 'bullays',
    id: 'sauce',
    name: 'Sauce',
    observedAt: '2026-12-08T10:00:00Z',
    amountCents: 6100,
    taxBasis: 'HT',
    priceBasis: 'pack',
    availability: 'available',
    prices: [
      { fulfillment: 'delivery', amountCents: 6100, taxBasis: 'HT', priceBasis: 'pack' },
      { fulfillment: 'pickup', amountCents: 5700, taxBasis: 'HT', priceBasis: 'pack' }
    ]
  },
  vatRate: 5.5,
  stockPacks: 4,
  availableOn: '2026-12-08',
  deliveryOn: '2026-12-08',
  validThrough: '2026-12-09'
}

it('keeps the observed purchase mode instead of choosing the lowest simultaneous price', () => {
  const read = (offer: SupplierDispatchOffer) =>
    readCurrentDispatchOffer('sauce', 5, 'kg', offer, '2026-12-08')
  expect(read(fact)).toMatchObject({ cause: 'fulfillment' })
  expect(read({ ...fact, fulfillment: 'delivery' })).toMatchObject({ offer: { price: 61 } })
  expect(
    read({ ...fact, fulfillment: 'pickup', product: { ...fact.product, amountCents: 5700 } })
  ).toMatchObject({ offer: { price: 57 } })
})

it('does not use a price per kilogram as a price per case', () => {
  expect(
    readCurrentDispatchOffer(
      'sauce',
      5,
      'kg',
      {
        ...fact,
        fulfillment: 'delivery',
        product: { ...fact.product, priceBasis: 'kg' }
      },
      '2026-12-08'
    )
  ).toMatchObject({ cause: 'offer' })
})
