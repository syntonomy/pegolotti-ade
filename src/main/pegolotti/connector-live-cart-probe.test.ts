import { beforeEach, expect, it, vi } from 'vitest'
import type { SupplierAdapter, SupplierCatalogueProduct } from './supplier-adapter'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import {
  pegolottiDeclarativeSupplierManifestSchema,
  pegolottiEasyCmdSupplierManifestSchema
} from '../../shared/pegolotti-connector-manifest'
import { probeConnectorLiveCart } from './connector-live-cart-probe'
import { SupplierPortalContractError } from './supplier-failure-log'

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

it('restores its own cart write after another request invalidates the probe', async () => {
  let quantity = 0
  let owned = true
  const operations: string[] = []
  const read = async (): Promise<PegolottiSupplierCart> => ({
    supplierId: 'connector-0123456789abcdef',
    lines: quantity
      ? [{ id: 'probe', productId: 'dessert', name: 'Dessert', quantity, amountCents: 765 }]
      : []
  })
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
      read,
      change: async (_account, change, _product, _expected, authorize) => {
        await authorize?.()
        operations.push(change.kind)
        quantity = change.kind === 'add' ? change.quantity : 0
        owned = false
        return read()
      }
    }
  }
  await expect(probeConnectorLiveCart('fixture', manifest, () => owned)).rejects.toMatchObject({
    proof: { restored: true, operations: ['read', 'add', 'restore'] }
  })
  expect(operations).toEqual(['add', 'remove'])
  expect(quantity).toBe(0)
})

it('restores a native Easy CMD draft and refuses a different qualified account before changing it', async () => {
  const nativeManifest = pegolottiEasyCmdSupplierManifestSchema.parse({
    version: 4,
    protocol: 'easycmd',
    name: 'Fournisseur natif',
    origin: 'https://supplier.example.com',
    orderDraft: true
  })
  let quantity = 0
  const read = async (): Promise<PegolottiSupplierCart> => ({
    supplierId: 'connector-0123456789abcdef',
    totalCents: 150 + 153 * quantity,
    lines: [
      { id: 'preserved', productId: 'fruit', name: 'Fruit', quantity: 3, amountCents: 150 },
      ...(quantity
        ? [
            {
              id: 'selected',
              productId: 'dessert',
              name: 'Dessert',
              quantity,
              amountCents: 153 * quantity
            }
          ]
        : [])
    ]
  })
  fixture.adapter = {
    id: 'connector-0123456789abcdef',
    name: 'Fournisseur natif',
    description: '',
    verifyAccount: async () => 'qualified-account',
    catalogue: async () => ({
      products: [{ id: 'dessert', name: 'Dessert', amountCents: 153, taxBasis: 'HT' }],
      nextCursor: null
    }),
    cart: {
      read,
      change: async (_account, change, _product, _expected, authorize) => {
        await authorize?.()
        if (change.kind === 'set-variant') {
          throw new Error('Unsupported variant change')
        }
        quantity = change.kind === 'remove' ? 0 : change.quantity
        return read()
      }
    }
  }
  await expect(
    probeConnectorLiveCart('fixture', nativeManifest, () => true, undefined, 'qualified-account')
  ).resolves.toMatchObject({
    operations: ['read', 'add', 'set-quantity', 'restore'],
    restored: true,
    accountKey: 'qualified-account'
  })
  await expect(
    probeConnectorLiveCart('fixture', nativeManifest, () => true, undefined, 'obsolete-account')
  ).rejects.toMatchObject({
    proof: { operations: [], restored: true },
    diagnostic: { phase: 'account', code: 'account-changed' }
  })
  expect(await read()).toEqual({
    supplierId: 'connector-0123456789abcdef',
    totalCents: 150,
    lines: [{ id: 'preserved', productId: 'fruit', name: 'Fruit', quantity: 3, amountCents: 150 }]
  })
})

it('pins each write to the current draft context and restores the initially absent draft', async () => {
  let draftId: string | null = null
  let quantity = 0
  const read = async (): Promise<PegolottiSupplierCart> => ({
    supplierId: 'connector-0123456789abcdef',
    totalCents: 153 * quantity,
    lines: quantity
      ? [
          {
            id: '73-dessert',
            productId: 'dessert',
            name: 'Dessert',
            quantity,
            amountCents: 153 * quantity
          }
        ]
      : []
  })
  fixture.adapter = {
    id: 'connector-0123456789abcdef',
    name: 'Fixture',
    description: '',
    verifyAccount: async () => 'same-account',
    catalogue: async () => ({
      products: [{ id: 'dessert', name: 'Dessert', amountCents: 153, taxBasis: 'HT' }],
      nextCursor: null
    }),
    cart: {
      read,
      readWithContext: async () => ({
        cart: await read(),
        contextKey: ['same-account', draftId ?? 'new'],
        establishment: 'Fixture'
      }),
      change: async (_account, change, _product, expected, authorize) => {
        await authorize?.()
        if (
          expected?.contextKey?.length !== 2 ||
          expected.contextKey[0] !== 'same-account' ||
          expected.contextKey[1] !== (draftId ?? 'new')
        ) {
          throw new Error('The draft context was not pinned to its latest identity')
        }
        if (change.kind === 'set-variant') {
          throw new Error('Unsupported variant change')
        }
        if (change.kind === 'add') {
          if (draftId !== null) {
            throw new Error('A draft already exists')
          }
          draftId = '73'
        } else if (draftId !== '73' || change.lineId !== '73-dessert') {
          throw new Error('The selected draft line changed')
        }
        quantity = change.kind === 'remove' ? 0 : change.quantity
        if (quantity === 0) {
          draftId = null
        }
        return read()
      }
    }
  }
  await expect(probeConnectorLiveCart('fixture', manifest, () => true)).resolves.toMatchObject({
    restored: true
  })
  expect(draftId).toBeNull()
  expect(await read()).toEqual({
    supplierId: 'connector-0123456789abcdef',
    totalCents: 0,
    lines: []
  })
})

it.each([
  {
    initial: 10,
    broken: true,
    minimum: 50,
    reachesMinimum: true,
    phase: 'minimum-quantity-change'
  },
  {
    initial: 10,
    broken: true,
    minimum: 50,
    reachesMinimum: true,
    phase: 'minimum-quantity-change',
    restoreBroken: true
  },
  {
    initial: 10,
    broken: false,
    minimum: 50,
    reachesMinimum: true,
    phase: 'restored-candidate-read',
    finalBroken: true
  },
  { initial: 10, broken: false, minimum: 50, reachesMinimum: true },
  { initial: 0, broken: false, minimum: 50, reachesMinimum: true },
  { initial: 10, broken: false, minimum: 500, reachesMinimum: false }
])('checks the category minimum and restores the native cart: %j', async (sample) => {
  const { initial, broken, minimum, reachesMinimum } = sample
  const finalBroken = 'finalBroken' in sample && sample.finalBroken
  const restoreBroken = 'restoreBroken' in sample && sample.restoreBroken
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
      if (restoreBroken && totals.includes(50) && quantity === initial) {
        throw new Error('private-restoration-response')
      }
      return nativeRead()
    }
  }
  const readCandidate = async (): Promise<PegolottiSupplierCart> => {
    const cart = await nativeRead()
    const current = quantity + otherQuantity
    if (
      (broken && current === 50) ||
      (finalBroken && totals.includes(50) && quantity === initial)
    ) {
      throw Object.assign(
        new SupplierPortalContractError('program-execution-failed private-response'),
        {
          connectorProgramRoute: {
            role: 'orderConditions',
            path: '/modules/minimum/ajax.php?token=private-token',
            queryKeys: ['token']
          }
        }
      )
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
  const probing = probeConnectorLiveCart(
    'fixture',
    {
      ...manifest,
      programs: { orderConditions: { source: 'return {orderConditions: []};' } }
    },
    () => true
  )
  await (broken || finalBroken
    ? expect(probing).rejects.toMatchObject({
        proof: { restored: true },
        diagnostic: {
          phase: sample.phase,
          code: 'incompatible-response',
          request: {
            role: 'orderConditions',
            route: '/modules/minimum/ajax.php',
            queryKeys: ['token'],
            failureCode: 'program-execution-failed'
          },
          program: {
            role: 'orderConditions',
            fingerprint: 'd64241b15fd6095223a66ac57d4dfb439ebd94902bef0ea47061f58047c14f91'
          }
        },
        ...(restoreBroken && {
          restorationDiagnostic: { phase: 'restore-write', code: 'operation-failed' }
        })
      })
    : expect(probing).resolves.toMatchObject({
        operations: expect.arrayContaining([
          minimum === 50 ? 'minimum-quantity' : 'minimum-quantity-not-tested',
          'restore'
        ]),
        restored: true
      }))
  if (broken || finalBroken) {
    const error: unknown = await probing.catch((error: unknown) => error)
    expect(JSON.stringify(error)).not.toContain('private-response')
    expect(JSON.stringify(error)).not.toContain('private-token')
    expect(JSON.stringify(error)).not.toContain('private-restoration-response')
  }
  expect(totals.includes(minimum)).toBe(reachesMinimum)
  expect(await nativeRead()).toEqual(baseline)
})
