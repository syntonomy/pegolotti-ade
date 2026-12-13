import { expect, it } from 'vitest'
import {
  connectorLiveCartThresholds,
  nextConnectorLiveCartQuantity
} from './connector-live-cart-threshold'

it('respects native cart rules when the catalogue has no special quantity rule', () => {
  expect(
    nextConnectorLiveCartQuantity(
      { minQuantity: null, quantityStep: null },
      { minQuantity: 5, quantityStep: 5 },
      10
    )
  ).toBe(15)
  expect(
    nextConnectorLiveCartQuantity(
      { minQuantity: 2, quantityStep: 3 },
      { minQuantity: 3, quantityStep: 4 },
      5
    )
  ).toBe(11)
})

it('checks an observed cart minimum using ordinary units without inventing product rules', () => {
  expect(
    connectorLiveCartThresholds(
      {
        supplierId: 'connector-0123456789abcdef',
        lines: [{ id: 'line', productId: 'dessert', name: 'Dessert', quantity: 10 }],
        orderConditions: [
          {
            id: 'cart-minimum',
            kind: 'minimum-quantity',
            scope: { kind: 'cart' },
            minimum: 50,
            current: 10,
            unit: 'articles',
            sourceUrl: 'https://supplier.example.com/cart',
            observedAt: '2026-12-01T10:00:00Z',
            blocksCheckout: true
          }
        ]
      },
      {
        id: 'dessert',
        name: 'Dessert',
        amountCents: 153,
        taxBasis: 'HT',
        minQuantity: null,
        quantityStep: null
      }
    )
  ).toMatchObject({ checks: [{ quantity: 50 }], untested: 0 })
})
