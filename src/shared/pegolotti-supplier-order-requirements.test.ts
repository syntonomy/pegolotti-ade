import { expect, it } from 'vitest'
import { supplierOrderConditionRequirement } from './pegolotti-supplier-order-requirements'

it('retains the purchase rule while excluding session URLs and current customer state from its evidence', () => {
  expect(
    supplierOrderConditionRequirement({
      id: 'minimum-50',
      kind: 'minimum-quantity',
      minimum: 50,
      current: 20,
      unit: 'articles',
      scope: {
        kind: 'category',
        category: 'Accueil',
        label: 'Customer scope',
        fulfillment: 'delivery'
      },
      sourceUrl: 'https://supplier.example.com/panier?action=show&token=private#customer',
      observedAt: '2026-12-07T10:00:00.000Z',
      blocksCheckout: true,
      label: 'Customer label',
      message: 'A customer-specific warning with their current basket.'
    })
  ).toEqual({
    id: 'minimum-50',
    kind: 'minimum-quantity',
    minimum: 50,
    unit: 'articles',
    scope: { kind: 'category', category: 'Accueil', fulfillment: 'delivery' },
    sourceUrl: 'https://supplier.example.com/panier'
  })
})
