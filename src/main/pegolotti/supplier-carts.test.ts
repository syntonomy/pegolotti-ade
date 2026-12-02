import { expect, it } from 'vitest'
import type {
  PegolottiCatalogueProduct,
  PegolottiSupplierCart
} from '../../shared/pegolotti-catalogue'
import type { SupplierAdapter } from './supplier-adapter'
import { assertPegolottiCartQuantity } from './supplier-cart-expectation'
import { SupplierCarts } from './supplier-carts'

it('opens review for the current cart and refuses a changed or empty cart', async () => {
  let cart: PegolottiSupplierCart = {
    supplierId: 'bullays',
    lines: [{ id: 'line', productId: 'offer', name: 'Riz', quantity: 2 }]
  }
  let openedAccount: string | undefined
  const adapter: SupplierAdapter = {
    id: 'bullays',
    name: 'Bullay’s',
    description: '',
    cart: {
      read: async () => cart,
      change: async () => {
        throw new Error('Unexpected cart write')
      }
    },
    openCheckout: async (account, assertCurrent) => {
      assertCurrent()
      openedAccount = account
      return 'checkout'
    }
  }
  const carts = new SupplierCarts(
    { product: () => null },
    () => adapter,
    async () => 'linked-account',
    () => false
  )
  const displayed = await carts.readCatalogueCart('bullays', 'profile-A')
  expect(displayed.checkout).toBe(true)
  const request = {
    profileId: 'profile-A',
    supplierId: 'bullays' as const,
    proof: displayed.proof!
  }
  await expect(carts.openCheckout(request, () => {})).resolves.toBe('checkout')
  expect(openedAccount).toBe('linked-account')
  openedAccount = undefined
  cart = { ...cart, lines: [{ ...cart.lines[0]!, quantity: 3 }] }
  await expect(carts.openCheckout(request, () => {})).rejects.toThrow(
    'Le panier fournisseur a changé'
  )
  expect(openedAccount).toBeUndefined()
  cart = { ...cart, lines: [] }
  await expect(carts.openCheckout(request, () => {})).rejects.toThrow(
    'Le panier fournisseur est vide'
  )
})

it('synchronizes an absolute catalogue quantity without adding to an existing supplier line', async () => {
  const product: PegolottiCatalogueProduct = {
    id: 'p-1',
    name: 'Riz',
    supplierId: 'bullays',
    observedAt: '2026-11-25T09:00:00Z',
    minQuantity: 2,
    quantityStep: 2
  }
  const existingLine = { id: 'row-1', productId: 'p-1', name: 'Riz', quantity: 12 }
  const unrelatedLine = { id: 'row-2', productId: 'p-2', name: 'Huile', quantity: 7 }
  let cart: PegolottiSupplierCart = { supplierId: 'bullays', lines: [existingLine, unrelatedLine] }
  let canChange = true
  const adapter: SupplierAdapter = {
    id: 'bullays',
    name: 'Bullay’s',
    description: '',
    cart: {
      read: async () => cart,
      async change(_account, change, _product, expected, authorizeWrite) {
        assertPegolottiCartQuantity(cart, expected)
        authorizeWrite?.()
        if (!canChange || change.kind === 'set-variant') {
          throw new Error('Modification indisponible')
        }
        const previous = cart.lines.find((line) =>
          change.kind === 'add' ? line.productId === change.productId : line.id === change.lineId
        )
        const lines = cart.lines.filter(({ id }) => id !== previous?.id)
        if (change.kind === 'add') {
          lines.unshift({
            ...(previous ?? existingLine),
            productId: change.productId,
            quantity: (previous?.quantity ?? 0) + change.quantity
          })
        } else if (!previous) {
          throw new Error('Ligne introuvable')
        } else if (change.kind === 'set-quantity') {
          lines.unshift({ ...previous, quantity: change.quantity })
        }
        cart = { ...cart, lines }
        return cart
      }
    }
  }
  const carts = new SupplierCarts(
    { product: (_supplierId, id) => (id === 'p-1' ? product : null) },
    () => adapter,
    async () => 'account-A',
    () => false
  )
  const set = (quantity: number) =>
    carts.setCatalogueCartQuantity('bullays', { productId: 'p-1', quantity }, 'profile-A', () => {})

  await expect(set(3)).rejects.toThrow()
  const updated = await set(2)
  expect(updated.lines).toEqual([
    { id: 'row-1', productId: 'p-1', name: 'Riz', quantity: 2, minQuantity: 2, quantityStep: 2 },
    unrelatedLine
  ])
  canChange = false
  expect(await set(2)).toEqual(updated)
  canChange = true
  const removed = await carts.setCatalogueCartQuantity(
    'bullays',
    { lineId: 'row-1', quantity: 0 },
    'profile-A',
    () => {}
  )
  expect(removed.lines).toEqual([unrelatedLine])
  const added = await set(4)
  expect(added.lines[0]).toMatchObject({ id: 'row-1', productId: 'p-1', quantity: 4 })
  cart = { ...cart, lines: [...cart.lines, { ...existingLine, id: 'row-3' }] }
  await expect(set(2)).rejects.toThrow()
  expect(cart.lines.map(({ id, quantity }) => [id, quantity])).toEqual([
    ['row-1', 4],
    ['row-2', 7],
    ['row-3', 12]
  ])
})
