import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import { createSupplierOrderConditionReader } from './supplier-portal-order-conditions'

function manifestWithProgram(source: string) {
  return pegolottiDeclarativeSupplierManifestSchema.parse({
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
    programs: { orderConditions: { source } },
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
}

it('rejects a missing warning below a verified minimum and retains that minimum once reached', async () => {
  const manifest = manifestWithProgram('return {orderConditions: []};')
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
  const failure = reader.read(cart, 'account')
  await expect(failure).rejects.toHaveProperty('code', 'order-conditions-not-retrieved')
  await expect(failure).rejects.toHaveProperty('requirements', [
    {
      id: 'minimum-items',
      kind: 'minimum-quantity',
      minimum: 50,
      unit: 'articles',
      scope: { kind: 'cart' },
      sourceUrl: 'https://script.example.com/cart'
    }
  ])
  const reached = await reader.read(
    { ...cart, lines: [{ ...cart.lines[0]!, quantity: 50 }] },
    'account'
  )
  expect(reached.orderConditions).toMatchObject([
    { id: 'minimum-items', minimum: 50, current: 50, blocksCheckout: false }
  ])
})

it('matches observed rules semantically across different ids and retains a newly observed threshold', async () => {
  const manifest = manifestWithProgram(`
    const quantity = input.cart.lines[0].quantity;
    if (quantity >= 60) return {orderConditions:[]};
    return {orderConditions:[{
      ...input.requirements[0], id:'category-minimum-0',
      sourceUrl:'https://script.example.com/cart?action=show',
      minimum:quantity === 20 ? 50 : 60, current:quantity,
      observedAt:input.observedAt, blocksCheckout:true
    }]};
  `)
  const reader = createSupplierOrderConditionReader(
    manifest,
    {
      read: async () => {
        throw new Error('No network read is part of this generated program')
      }
    },
    async () => {}
  )
  const cart = (quantity: number): PegolottiSupplierCart => ({
    supplierId: 'connector-0123456789abcdef',
    lines: [{ id: 'dessert', productId: 'dessert', name: 'Dessert', quantity }]
  })
  expect((await reader.read(cart(20), 'account')).orderConditions).toMatchObject([
    { id: 'minimum-items', minimum: 50, current: 20, blocksCheckout: true }
  ])
  expect((await reader.read(cart(25), 'account')).orderConditions).toMatchObject([
    { id: 'minimum-items', minimum: 60, current: 25, blocksCheckout: true }
  ])
  expect((await reader.read(cart(60), 'account')).orderConditions).toMatchObject([
    { id: 'minimum-items', minimum: 60, current: 60, blocksCheckout: false }
  ])
})

it('reports an unknown condition when the program does not recognize the portal wording', async () => {
  const manifest = manifestWithProgram("throw new Error('order-condition-format-unknown');")
  const reader = createSupplierOrderConditionReader(
    manifest,
    {
      read: async () => {
        throw new Error('No network read is part of this generated program')
      }
    },
    async () => {}
  )
  const cart = await reader.read(
    {
      supplierId: 'connector-0123456789abcdef',
      lines: [{ id: 'dessert', productId: 'dessert', name: 'Dessert', quantity: 20 }]
    },
    'account'
  )
  expect(cart.orderConditions).toMatchObject([
    { id: 'minimum-items', minimum: 50, current: 20, blocksCheckout: true },
    { id: 'order-conditions-unverified', kind: 'portal-blocker', scope: { kind: 'unknown' } }
  ])
})
