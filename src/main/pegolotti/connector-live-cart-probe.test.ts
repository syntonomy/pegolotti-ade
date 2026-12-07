import { beforeEach, expect, it, vi } from 'vitest'
import type { SupplierAdapter } from './supplier-adapter'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { probeConnectorLiveCart } from './connector-live-cart-probe'

const fixture = vi.hoisted((): { adapter: SupplierAdapter | null } => ({ adapter: null }))
vi.mock('./supplier-connectors', () => ({
  createSupplierConnector: () => ({ adapter: fixture.adapter, session: { close() {} } })
}))
const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
  version: 1,
  name: 'Fournisseur fictif',
  origin: 'https://supplier.example.com',
  loginPath: '/login',
  routes: {
    account: '/account',
    catalogue: '/catalogue',
    orders: '/orders',
    cart: '/cart',
    cartMutation: '/cart'
  },
  orderSource: 'invoice',
  invoiceImport: { mode: 'manual', reason: 'Pas de PDF dans cette fixture.' }
})

beforeEach(() => {
  fixture.adapter = null
})

it('restores the original cart after a mutation was applied but its response failed', async () => {
  let quantity = 5
  let failed = false
  fixture.adapter = {
    id: 'connector-0123456789abcdef',
    name: 'Fixture',
    description: 'Fournisseur fictif du test de restauration.',
    verifyAccount: async () => 'same-account',
    catalogue: async () => ({
      products: [
        {
          id: 'dessert',
          name: 'Dessert',
          amountCents: 153,
          taxBasis: 'HT',
          minQuantity: 5,
          quantityStep: 5
        }
      ],
      nextCursor: null
    }),
    cart: {
      read: async () => ({
        supplierId: 'connector-0123456789abcdef',
        lines: [
          {
            id: 'original',
            productId: 'dessert',
            name: 'Dessert',
            quantity,
            amountCents: 153 * quantity
          }
        ]
      }),
      change: async (_account, change, _product, _expected, authorize) => {
        await authorize?.()
        if (change.kind !== 'set-quantity') {
          throw new Error('Unexpected fixture action')
        }
        quantity = change.quantity
        if (!failed) {
          failed = true
          throw new Error('Mutation applied; response rejected')
        }
        return {
          supplierId: 'connector-0123456789abcdef',
          lines: [
            {
              id: 'original',
              productId: 'dessert',
              name: 'Dessert',
              quantity,
              amountCents: 153 * quantity
            }
          ]
        }
      }
    }
  }
  await expect(probeConnectorLiveCart('fixture', manifest, () => true)).rejects.toMatchObject({
    proof: { restored: true }
  })
  expect(quantity).toBe(5)
})
