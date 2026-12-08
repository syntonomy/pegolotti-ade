import { beforeEach, expect, it, vi } from 'vitest'
import type { SupplierAdapter, SupplierCatalogueProduct } from './supplier-adapter'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { probeConnectorLiveCart } from './connector-live-cart-probe'

const fixture = vi.hoisted(
  (): { adapter: SupplierAdapter | null; protocolCart: SupplierAdapter['cart'] } => ({
    adapter: null,
    protocolCart: undefined
  })
)
vi.mock('./supplier-connectors', () => ({
  createSupplierConnector: (
    _profile: string,
    _manifest: unknown,
    _options: unknown,
    captureProtocolCart?: (cart: NonNullable<SupplierAdapter['cart']>) => void
  ) => {
    const protocol = fixture.protocolCart ?? fixture.adapter?.cart
    if (protocol) {
      captureProtocolCart?.(protocol)
    }
    return { adapter: fixture.adapter, session: { close() {} } }
  }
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
  fixture.protocolCart = undefined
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

it.each([
  { initial: 10, broken: true, minimum: 50, reachesMinimum: true },
  { initial: 10, broken: false, minimum: 50, reachesMinimum: true },
  { initial: 0, broken: false, minimum: 50, reachesMinimum: true },
  { initial: 10, broken: false, minimum: 500, reachesMinimum: false }
])(
  'checks the category minimum and restores the native cart: %j',
  async ({ initial, broken, minimum, reachesMinimum }) => {
    let quantity = initial
    const otherQuantity = initial ? 10 : 0
    const totals: number[] = []
    const product: SupplierCatalogueProduct = {
      id: 'dessert',
      name: 'Dessert',
      category: 'Accueil',
      amountCents: 153,
      taxBasis: 'HT',
      minQuantity: 5,
      quantityStep: 5
    }
    const nativeRead = async (): Promise<PegolottiSupplierCart> => ({
      supplierId: 'connector-0123456789abcdef',
      totalCents: 153 * quantity + 183 * otherQuantity,
      lines: [
        ...(quantity
          ? [
              {
                id: 'selected',
                productId: 'dessert',
                name: 'Dessert',
                quantity,
                category: 'accueil',
                minQuantity: 5,
                quantityStep: 5,
                amountCents: 153 * quantity
              }
            ]
          : []),
        ...(otherQuantity
          ? [
              {
                id: 'other',
                productId: 'fruit',
                name: 'Fruit',
                quantity: otherQuantity,
                category: 'accueil',
                amountCents: 183 * otherQuantity
              }
            ]
          : [])
      ]
    })
    const nativeCart: NonNullable<SupplierAdapter['cart']> = {
      read: nativeRead,
      change: async (_account, change, _product, _expected, authorize) => {
        await authorize?.()
        if (change.kind === 'set-variant') {
          throw new Error('Unsupported variant change')
        }
        quantity = change.kind === 'remove' ? 0 : change.quantity
        totals.push(quantity + otherQuantity)
        return nativeRead()
      }
    }
    const readCandidate = async (): Promise<PegolottiSupplierCart> => {
      const cart = await nativeRead()
      const current = quantity + otherQuantity
      if (broken && current === 50) {
        throw new Error('The rendered warning is absent at the threshold')
      }
      return {
        ...cart,
        orderConditions: [
          {
            id: 'category-minimum',
            kind: 'minimum-quantity',
            scope: { kind: 'category', category: 'Accueil' },
            minimum,
            current,
            unit: 'articles',
            sourceUrl: 'https://supplier.example.com/cart',
            observedAt: '2026-12-01T10:00:00Z',
            blocksCheckout: current < minimum
          }
        ]
      }
    }
    fixture.protocolCart = nativeCart
    fixture.adapter = {
      id: 'connector-0123456789abcdef',
      name: 'Fixture',
      description: 'Supplier threshold fixture',
      verifyAccount: async () => 'same-account',
      catalogue: async () => ({ products: [product], nextCursor: null }),
      cart: {
        read: readCandidate,
        change: async (...args) => {
          await nativeCart.change(...args)
          return readCandidate()
        }
      }
    }
    const baseline = await nativeRead()
    await (broken
      ? expect(probeConnectorLiveCart('fixture', manifest, () => true)).rejects.toMatchObject({
          proof: { restored: true }
        })
      : expect(probeConnectorLiveCart('fixture', manifest, () => true)).resolves.toMatchObject({
          operations: expect.arrayContaining([
            minimum === 50 ? 'minimum-quantity' : 'minimum-quantity-not-tested',
            'restore'
          ]),
          restored: true
        }))
    expect(totals.includes(minimum)).toBe(reachesMinimum)
    expect(await nativeRead()).toEqual(baseline)
  }
)
