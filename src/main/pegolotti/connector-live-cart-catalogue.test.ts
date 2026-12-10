import { beforeEach, expect, it, vi } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { verifySupplierConnectorLiveRead } from './supplier-connectors'
import { probeConnectorLiveCart } from './connector-live-cart-probe'
import {
  readConnectorLiveCartProduct,
  type VerifiedConnectorLiveCatalogue
} from './connector-live-cart-catalogue'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'

const portal = vi.hoisted(() => ({
  accountId: 'account-a',
  catalogueReadable: true,
  quantityRules: true,
  quantity: 5
}))

vi.mock('./declarative-supplier-session', () => {
  const read = async (url: string) => {
    const parsed = new URL(url, 'https://supplier.example.com')
    if (parsed.pathname === '/account') {
      return Response.json({ id: portal.accountId, authenticated: true })
    }
    if (parsed.pathname === '/catalogue') {
      if (!portal.catalogueReadable) {
        throw new Error('The fictional catalogue is no longer available after its full read.')
      }
      return Response.json(
        parsed.searchParams.has('cursor')
          ? {
              products: [
                {
                  id: 'dessert',
                  name: 'Dessert',
                  amountCents: 153,
                  taxBasis: 'HT',
                  ...(portal.quantityRules && { minQuantity: 5, quantityStep: 5 })
                }
              ],
              nextCursor: null
            }
          : {
              products: [{ id: 'carrot', name: 'Carotte', amountCents: 249, taxBasis: 'HT' }],
              nextCursor: 'second'
            }
      )
    }
    if (parsed.pathname === '/cart') {
      return Response.json({
        lines: [
          {
            id: 'dessert-line',
            productId: 'dessert',
            name: 'Dessert',
            quantity: portal.quantity,
            amountCents: 153 * portal.quantity
          }
        ],
        totalCents: 153 * portal.quantity
      })
    }
    throw new Error('Unknown fictional portal route')
  }
  return {
    createDeclarativeSupplierSession: () => ({
      read,
      readJson: read,
      confirmLoginDestination: async () => {},
      postJson: async (path: string, body: unknown) => {
        if (
          path !== '/cart/lines' ||
          !body ||
          typeof body !== 'object' ||
          !('kind' in body) ||
          body.kind !== 'set-quantity' ||
          !('lineId' in body) ||
          body.lineId !== 'dessert-line' ||
          !('quantity' in body) ||
          typeof body.quantity !== 'number'
        ) {
          throw new Error('Unsupported fictional cart mutation')
        }
        portal.quantity = body.quantity
        return Response.json({})
      },
      close() {}
    })
  }
})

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
    cartMutation: '/cart/lines'
  },
  orderSource: 'invoice',
  invoiceImport: { mode: 'manual', reason: 'Pas de PDF dans cette fixture.' }
})

beforeEach(() => {
  portal.accountId = 'account-a'
  portal.catalogueReadable = true
  portal.quantityRules = true
  portal.quantity = 5
})

async function readVerifiedCatalogue(current: () => boolean = () => true) {
  let catalogue: VerifiedConnectorLiveCatalogue | undefined
  await verifySupplierConnectorLiveRead('fixture', manifest, current, (verified) => {
    catalogue = verified
  })
  if (!catalogue) {
    throw new Error('No complete native catalogue was verified.')
  }
  portal.catalogueReadable = false
  return catalogue
}

it('tests and restores the cart using the same native full read when another catalogue read is unavailable', async () => {
  const catalogue = await readVerifiedCatalogue()
  await expect(
    probeConnectorLiveCart('fixture', manifest, () => true, catalogue)
  ).resolves.toMatchObject({
    operations: ['read', 'set-quantity', 'restore'],
    restored: true
  })
  expect(portal.quantity).toBe(5)
})

it('rejects a different account before the previously verified reference can modify its cart', async () => {
  const catalogue = await readVerifiedCatalogue()
  portal.accountId = 'account-b'
  await expect(
    probeConnectorLiveCart('fixture', manifest, () => true, catalogue)
  ).rejects.toMatchObject({
    proof: { operations: [], restored: true },
    diagnostic: { phase: 'account', code: 'account-changed' }
  })
  expect(portal.quantity).toBe(5)
})

it('refuses a verified catalogue from a different profile', async () => {
  const catalogue = await readVerifiedCatalogue()
  await expect(
    probeConnectorLiveCart('other-profile', manifest, () => true, catalogue)
  ).rejects.toMatchObject({
    proof: { operations: [], restored: true },
    diagnostic: { phase: 'account', code: 'request-changed' }
  })
  expect(portal.quantity).toBe(5)
})

it('refuses a verified catalogue from another manifest object', async () => {
  const catalogue = await readVerifiedCatalogue()
  await expect(
    probeConnectorLiveCart('fixture', { ...manifest }, () => true, catalogue)
  ).rejects.toMatchObject({
    proof: { operations: [], restored: true },
    diagnostic: { phase: 'account', code: 'request-changed' }
  })
  expect(portal.quantity).toBe(5)
})

it('retains the original read authority when another caller tries to reuse its catalogue', async () => {
  let current = true
  const catalogue = await readVerifiedCatalogue(() => current)
  current = false
  await expect(
    probeConnectorLiveCart('fixture', manifest, () => true, catalogue)
  ).rejects.toMatchObject({
    proof: { operations: [], restored: true },
    diagnostic: { phase: 'account' }
  })
  expect(portal.quantity).toBe(5)
})

it('tests and restores ordinary unit quantities when the full read finds no special quantity rules', async () => {
  portal.quantityRules = false
  const catalogue = await readVerifiedCatalogue()
  await expect(
    probeConnectorLiveCart('fixture', manifest, () => true, catalogue)
  ).resolves.toMatchObject({
    operations: ['read', 'set-quantity', 'restore'],
    restored: true
  })
  expect(portal.quantity).toBe(5)
})

it('selects a cart line that can reach its amount minimum ahead of a new product with published quantity rules', async () => {
  const products = [
    {
      id: 'new-product',
      name: 'Produit unitaire fictif',
      amountCents: 1,
      taxBasis: 'HT',
      minQuantity: 1,
      quantityStep: 1
    },
    {
      id: 'existing-product',
      name: 'Produit déjà au panier',
      amountCents: 5499,
      taxBasis: 'HT',
      minQuantity: null,
      quantityStep: null
    }
  ] as const
  const baseline: PegolottiSupplierCart = {
    supplierId: 'connector-0123456789abcdef',
    totalCents: 5499,
    totalTaxBasis: 'HT',
    lines: [
      {
        id: 'existing-line',
        productId: 'existing-product',
        name: 'Produit déjà au panier',
        quantity: 1,
        amountCents: 5499
      }
    ],
    orderConditions: [
      {
        id: 'cart-minimum',
        kind: 'minimum-amount',
        scope: { kind: 'cart' },
        minimumCents: 30000,
        currentCents: 5499,
        currency: 'EUR',
        taxBasis: 'HT',
        sourceUrl: 'https://supplier.example.com/cart',
        observedAt: '2026-12-01T10:00:00Z',
        blocksCheckout: true
      }
    ]
  }
  const selected = await readConnectorLiveCartProduct(
    manifest,
    {
      id: 'connector-0123456789abcdef',
      name: 'Fixture',
      description: '',
      catalogue: async () => ({ products: [...products], nextCursor: null })
    },
    'account-a',
    baseline,
    async () => {},
    { profileId: 'fixture', manifest, accountKey: 'account-a', products, assertCurrent() {} }
  )
  expect(selected.id).toBe('existing-product')
})
