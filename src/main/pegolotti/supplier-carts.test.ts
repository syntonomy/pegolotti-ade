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

it('projects sale-unit facts only for the exact catalogue variant in the supplier cart', async () => {
  const product: PegolottiCatalogueProduct = {
    supplierId: 'bullays',
    id: 'sauce',
    name: 'Sauce',
    observedAt: '2026-12-08T10:00:00Z',
    packaging: '5 sachets de 2 kg',
    format: '12 kg',
    unit: 'colis'
  }
  const supplier: SupplierAdapter = {
    id: 'bullays',
    name: 'Fournisseur',
    description: '',
    cart: {
      read: async () => ({
        supplierId: 'bullays',
        lines: [
          { id: 'exact', productId: 'sauce', name: 'Sauce', quantity: 1, variantKey: 'sauce' },
          {
            id: 'other',
            productId: 'sauce',
            name: 'Autre variante',
            quantity: 1,
            variantKey: 'other'
          }
        ]
      }),
      change: async () => {
        throw new Error('Unexpected cart write')
      }
    }
  }
  const carts = new SupplierCarts(
    { product: () => product },
    () => supplier,
    async () => 'account',
    () => false
  )
  const cart = await carts.readCatalogueCart('bullays', 'restaurant')
  expect(cart.lines[0]).toMatchObject({
    packaging: '5 sachets de 2 kg',
    format: '12 kg',
    unit: 'colis'
  })
  expect(cart.lines[1]).not.toHaveProperty('packaging')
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

it('enforces supplier minimums and steps for agent changes and rechecks them before writing', async () => {
  const product: PegolottiCatalogueProduct = {
    id: 'dessert',
    name: 'Dessert',
    supplierId: 'bullays',
    observedAt: '2026-12-07T10:00:00Z',
    minQuantity: 5,
    quantityStep: 5
  }
  let cart: PegolottiSupplierCart = {
    supplierId: 'bullays',
    lines: [{ id: 'dessert-line', productId: 'dessert', name: 'Dessert', quantity: 5 }]
  }
  const adapter: SupplierAdapter = {
    id: 'bullays',
    name: 'Bullay’s',
    description: '',
    cart: {
      read: async () => cart,
      async change(_account, change) {
        if (change.kind !== 'set-quantity') {
          throw new Error('Unsupported fixture operation')
        }
        cart = { ...cart, lines: [{ ...cart.lines[0]!, quantity: change.quantity }] }
        return cart
      }
    }
  }
  const carts = new SupplierCarts(
    { product: () => product },
    () => adapter,
    async () => 'account',
    () => false
  )
  await expect(
    carts.prepareCartChange('bullays', { kind: 'add', productId: 'dessert', quantity: 1 })
  ).rejects.toThrow('minimum ou le pas')
  await expect(
    carts.prepareCartChange('bullays', {
      kind: 'set-quantity',
      lineId: 'dessert-line',
      quantity: 6
    })
  ).rejects.toThrow('minimum ou le pas')
  const prepared = await carts.prepareCartChange('bullays', {
    kind: 'set-quantity',
    lineId: 'dessert-line',
    quantity: 15
  })
  product.minQuantity = 10
  product.quantityStep = 10
  await expect(carts.confirmCartChange(prepared.intentId)).rejects.toThrow('minimum ou le pas')
  expect(cart.lines[0]?.quantity).toBe(5)
  const valid = await carts.prepareCartChange('bullays', {
    kind: 'set-quantity',
    lineId: 'dessert-line',
    quantity: 10
  })
  expect((await carts.confirmCartChange(valid.intentId)).lines[0]?.quantity).toBe(10)
})
