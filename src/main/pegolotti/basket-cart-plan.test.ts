import { expect, it } from 'vitest'
import type { PegolottiBasketResult } from '../../shared/pegolotti-basket'
import { endOfBasketPlanDay, prepareBasketCartPlan } from './basket-cart-plan'

it('keeps a cart plan until the end of the Paris day it was calculated on', () => {
  expect(new Date(endOfBasketPlanDay(Date.parse('2026-12-13T09:15:00Z'))).toISOString()).toBe(
    '2026-12-13T23:00:00.000Z'
  )
  expect(new Date(endOfBasketPlanDay(Date.parse('2026-12-13T23:30:00Z'))).toISOString()).toBe(
    '2026-12-14T23:00:00.000Z'
  )
  expect(new Date(endOfBasketPlanDay(Date.parse('2026-07-01T21:59:00Z'))).toISOString()).toBe(
    '2026-07-01T22:00:00.000Z'
  )
})

it('prepares the other carts around a cart-less supplier and flags direct-order drafts', () => {
  const line = { productName: 'Fraisier', offerName: 'Fraisier', packs: 2, quantity: 2 } as const
  const result: PegolottiBasketResult = {
    status: 'optimal',
    lines: [
      {
        ...line,
        productId: 'fraisier',
        supplierId: 'hfs',
        supplierProductId: 'hfs-1',
        storeOfferLinkId: 'link-hfs',
        unit: 'piece',
        subtotalCents: 3000
      },
      {
        ...line,
        productId: 'fraisier',
        supplierId: 'khadispal78',
        supplierProductId: 'kh-1',
        storeOfferLinkId: 'link-kh',
        unit: 'piece',
        subtotalCents: 2800
      }
    ],
    suppliers: [],
    payableCents: 5800,
    deferredCreditCents: 0,
    engine: {
      version: 'lab-v25',
      asOf: '2026-12-13',
      searchComplete: true,
      blockers: [],
      source: 'current'
    }
  }

  const { plan } = prepareBasketCartPlan(result, [], { revision: 'r1' }, (supplierId) => ({
    entry: supplierId === 'hfs' ? 'direct-order' : 'unavailable',
    variants: false,
    checkout: 'unavailable',
    orderMinimums: 0
  }))

  expect(plan?.result.cartUnavailableSuppliers).toEqual(['khadispal78'])
  expect(plan?.result.directOrderSuppliers).toEqual(['hfs'])
  expect(plan?.result.lines.map(({ supplierId }) => supplierId)).toEqual(['hfs', 'khadispal78'])
})
