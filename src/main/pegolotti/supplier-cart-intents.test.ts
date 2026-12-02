import { expect, it } from 'vitest'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import type { SupplierAdapter } from './supplier-adapter'
import { projectSupplierCartRead, readSupplierCartEvidence } from './supplier-cart-intents'

it('attests the exact cart scope separately from its contents and keeps native identifiers private', async () => {
  let account = 'account-A'
  let cartIdentity = 'native-cart-A'
  let establishment = 'Halle A'
  let deliveryContext = 'address-A'
  const flour = { id: 'row-2', productId: 'p-19', name: 'Farine', quantity: 2, amountCents: 366 }
  const oil = { id: 'row-7', productId: 'p-21', name: 'Huile', quantity: 1, amountCents: 595 }
  let cart: PegolottiSupplierCart = { supplierId: 'metro', lines: [flour, oil], totalCents: 961 }
  const adapter: SupplierAdapter = {
    id: 'metro',
    name: 'METRO',
    description: '',
    cart: {
      read: async () => cart,
      readWithContext: async () => ({
        cart,
        establishment,
        cartIdentity,
        contextKey: [cartIdentity, establishment, deliveryContext]
      }),
      change: async () => cart
    }
  }
  const read = async (profile = 'profile-A') =>
    projectSupplierCartRead(
      profile,
      await readSupplierCartEvidence(
        'metro',
        () => adapter,
        async () => account
      )
    )
  const before = await read()
  expect(before.proof.scopeFingerprint).toMatch(/^[a-f0-9]{64}$/u)
  expect(before.proof.contentFingerprint).toMatch(/^[a-f0-9]{64}$/u)
  expect(JSON.stringify(before)).not.toMatch(
    /profile-A|account-A|native-cart-A|Halle A|address-A|accountProof|contextKey/u
  )
  cart = { ...cart, lines: [oil, flour] }
  expect((await read()).proof).toEqual(before.proof)
  cart = { ...cart, lines: [{ ...flour, quantity: 3, amountCents: 549 }, oil], totalCents: 1144 }
  const changed = await read()
  expect(changed.proof.scopeFingerprint).toBe(before.proof.scopeFingerprint)
  expect(changed.proof.contentFingerprint).not.toBe(before.proof.contentFingerprint)
  cart = { ...cart, lines: [flour, oil], totalCents: 961 }
  expect((await read()).proof).toEqual(before.proof)
  expect((await read('profile-B')).proof.scopeFingerprint).not.toBe(before.proof.scopeFingerprint)
  account = 'account-B'
  expect((await read()).proof.scopeFingerprint).not.toBe(before.proof.scopeFingerprint)
  account = 'account-A'
  establishment = 'Halle B'
  expect((await read()).proof.scopeFingerprint).not.toBe(before.proof.scopeFingerprint)
  establishment = 'Halle A'
  deliveryContext = 'address-B'
  expect((await read()).proof.scopeFingerprint).not.toBe(before.proof.scopeFingerprint)
  deliveryContext = 'address-A'
  cartIdentity = 'native-cart-B'
  const replaced = await read()
  expect(replaced.proof.scopeFingerprint).not.toBe(before.proof.scopeFingerprint)
  expect(replaced.proof.contentFingerprint).toBe(before.proof.contentFingerprint)
})

it.each(['bullays', 'halal-food-service'] as const)(
  'compares empty %s carts without assuming an identity from the account or establishment',
  async (supplierId) => {
    const cart: PegolottiSupplierCart = { supplierId, lines: [] }
    const adapter: SupplierAdapter = {
      id: supplierId,
      name: supplierId,
      description: '',
      cart: {
        read: async () => cart,
        change: async () => cart
      }
    }
    const read = async () =>
      projectSupplierCartRead(
        'profile-A',
        await readSupplierCartEvidence(
          supplierId,
          () => adapter,
          async () => 'account-A'
        )
      )
    const empty = await read()
    expect(empty.proof).toEqual({
      scopeFingerprint: null,
      contentFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/u)
    })
    expect(await read()).toEqual(empty)
    adapter.cart!.readWithContext = async () => ({
      cart,
      contextKey: ['counter-A'],
      establishment: 'counter-A'
    })
    expect(await read()).toEqual(empty)
  }
)
