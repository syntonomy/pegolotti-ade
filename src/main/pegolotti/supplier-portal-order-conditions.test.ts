import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import { createSupplierOrderConditionReader } from './supplier-portal-order-conditions'

it('retains a declared minimum when its generated reader returns no current warning', async () => {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Fournisseur programmé',
    origin: 'https://script.example.com',
    loginPath: '/login',
    routes: {
      account: '/account',
      catalogue: '/products',
      orders: '/orders',
      cart: '/cart',
      cartMutation: '/cart/lines'
    },
    orderSource: 'invoice',
    invoiceImport: { mode: 'manual', reason: 'Pas de facture publiée.' },
    programs: { orderConditions: { source: 'return {orderConditions: []};' } },
    orderRequirements: [
      {
        id: 'minimum-items',
        kind: 'minimum-quantity',
        minimum: 50,
        unit: 'articles',
        scope: { kind: 'cart' },
        sourceUrl: 'https://script.example.com/cart'
      }
    ],
    recipe: {
      account: '{}',
      catalogueFirst: '{}',
      catalogueNext: '{}',
      cart: ['{}', '{}', '{}', '{}', '{}']
    }
  })
  const reader = createSupplierOrderConditionReader(
    manifest,
    {
      read: async () => {
        throw new Error('No network read is part of this generated program')
      }
    },
    async () => {}
  )
  const cart: PegolottiSupplierCart = {
    supplierId: 'connector-0123456789abcdef',
    lines: [{ id: 'dessert', productId: 'dessert', name: 'Dessert', quantity: 20 }]
  }
  expect((await reader.read(cart, 'account')).orderConditions).toMatchObject([
    { id: 'minimum-items', minimum: 50, current: 20, blocksCheckout: true }
  ])
  const reached = await reader.read(
    { ...cart, lines: [{ ...cart.lines[0]!, quantity: 50 }] },
    'account'
  )
  expect(reached.orderConditions).toMatchObject([
    { id: 'minimum-items', minimum: 50, current: 50, blocksCheckout: false }
  ])
})
