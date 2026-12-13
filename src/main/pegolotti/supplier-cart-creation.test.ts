import { expect, it } from 'vitest'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import type { SupplierAdapter } from './supplier-adapter'
import { SupplierCarts } from './supplier-carts'

it('keeps catalogue edits usable after the first add creates a supplier draft identity', async () => {
  let identity = 'new'
  let cart: PegolottiSupplierCart = { supplierId: 'connector-fixture', lines: [] }
  const adapter: SupplierAdapter = {
    id: 'connector-fixture',
    name: 'Fournisseur',
    description: '',
    cart: {
      read: async () => cart,
      readWithContext: async () => ({
        cart,
        cartIdentity: identity,
        contextKey: ['account', identity],
        establishment: 'Établissement'
      }),
      async change(_account, change, _product, _expected, authorizeWrite) {
        await authorizeWrite?.()
        if (change.kind !== 'add' && change.kind !== 'set-quantity') {
          throw new Error('Unexpected change')
        }
        identity = 'draft-42'
        cart = {
          supplierId: 'connector-fixture',
          lines: [{ id: 'line-20', productId: '20', name: 'Riz', quantity: change.quantity }]
        }
        return cart
      }
    }
  }
  const journal: unknown[] = []
  const carts = new SupplierCarts(
    {
      product: () => ({
        id: '20',
        name: 'Riz',
        supplierId: 'connector-fixture',
        observedAt: '2026-12-09T00:00:00Z'
      })
    },
    () => adapter,
    async () => 'account',
    () => false,
    (event) => journal.push(event)
  )
  const initial = await carts.readCatalogueCart('connector-fixture', 'profile-A')
  const added = await carts.setCatalogueCartQuantity(
    'connector-fixture',
    { productId: '20', quantity: 1, scopeFingerprint: initial.proof!.scopeFingerprint! },
    'profile-A',
    () => {}
  )
  const updated = await carts.setCatalogueCartQuantity(
    'connector-fixture',
    { productId: '20', quantity: 2, scopeFingerprint: added.proof!.scopeFingerprint! },
    'profile-A',
    () => {}
  )
  expect(updated.lines).toMatchObject([{ id: 'line-20', productId: '20', quantity: 2 }])
  expect(journal).toEqual([
    { code: 'cart-changed', operation: 'cart', supplierId: 'connector-fixture' },
    { code: 'cart-changed', operation: 'cart', supplierId: 'connector-fixture' }
  ])
})
