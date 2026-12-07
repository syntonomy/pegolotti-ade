import { beforeEach, expect, it, vi } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { SupplierLoginRequired } from './supplier-adapter'
import { SupplierPortalContractError } from './supplier-failure-log'
import { verifySupplierConnectorLiveRead } from './supplier-connectors'

const portal = vi.hoisted(
  (): {
    accountId: string
    authenticated: boolean | undefined
    catalogue: unknown
    catalogueNext: unknown
    cart: unknown
    orders: unknown
    afterCatalogue: () => void
  } => ({
    accountId: '',
    authenticated: true,
    catalogue: null,
    catalogueNext: null,
    cart: null,
    orders: { orders: [] },
    afterCatalogue: () => {}
  })
)

vi.mock('./declarative-supplier-session', () => {
  const read = async (url: string) => {
    const path = new URL(url, 'https://supplier.example.com').pathname
    if (path === '/api/account') {
      return Response.json({ id: portal.accountId, authenticated: portal.authenticated })
    }
    if (path === '/api/catalogue') {
      portal.afterCatalogue()
      return Response.json(
        new URL(url, 'https://supplier.example.com').searchParams.has('cursor')
          ? portal.catalogueNext
          : portal.catalogue
      )
    }
    if (path === '/api/orders') {
      return Response.json(portal.orders)
    }
    if (path === '/api/cart') {
      return Response.json(portal.cart)
    }
    throw new Error('The fictional portal exposes only account, catalogue and cart reads')
  }
  return {
    createDeclarativeSupplierSession: () => ({
      read,
      readJson: read,
      confirmLoginDestination: async () => {},
      openLogin: async () => {
        throw new Error('A live-read check cannot open a login form')
      },
      postJson: async () => {
        throw new Error('A live-read check cannot write to the supplier')
      },
      close() {}
    })
  }
})

const completeDefinition = {
  version: 1,
  name: 'Fournisseur de recette',
  origin: 'https://supplier.example.com',
  loginPath: '/login',
  routes: {
    account: '/api/account',
    catalogue: '/api/catalogue',
    orders: '/api/orders',
    cart: '/api/cart',
    cartMutation: '/api/cart/lines'
  },
  invoiceImport: { mode: 'manual', reason: 'Import manuel sur ce portail fictif.' },
  orderSource: 'invoice',
  checkout: { state: 'unavailable', reason: 'Aucun paiement dans cette recette.' }
}

function partialManifest() {
  return pegolottiDeclarativeSupplierManifestSchema.parse({
    ...completeDefinition,
    mode: 'catalogue-read-only',
    catalogueCoverage: 'partial',
    routes: { account: '/api/account', catalogue: '/api/catalogue' },
    recipe: {
      account: { id: 'fixture-account', authenticated: true },
      catalogueFirst: {
        products: [{ id: 'rice-5', name: 'Riz basmati', amountCents: 2100, taxBasis: 'HT' }],
        nextCursor: null
      }
    }
  })
}

beforeEach(() => {
  portal.accountId = 'account-a'
  portal.authenticated = true
  portal.afterCatalogue = () => {}
  portal.catalogueNext = null
  portal.cart = { lines: [], totalCents: 0 }
  portal.orders = { orders: [] }
  portal.catalogue = {
    products: [{ id: 'CAROTTES-1', name: 'Carottes', amountCents: 249, taxBasis: 'HT' }],
    nextCursor: null,
    incomplete: true
  }
})

it('rejects a declared cart that cannot be read from the authenticated portal before activation', async () => {
  portal.catalogue = {
    products: [{ id: 'CAROTTES-1', name: 'Carottes', amountCents: 249, taxBasis: 'HT' }],
    nextCursor: null
  }
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse(completeDefinition)
  portal.cart = { unavailable: true }
  await expect(
    verifySupplierConnectorLiveRead('restaurant-fixture', manifest, () => true)
  ).rejects.toBeInstanceOf(SupplierPortalContractError)
  portal.cart = {
    lines: [{ id: 'line-1', productId: 'CAROTTES-1', name: 'Carottes', quantity: 5 }],
    totalCents: 1245
  }
  await expect(
    verifySupplierConnectorLiveRead('restaurant-fixture', manifest, () => true)
  ).resolves.toMatchObject({
    accountKey: 'efe926eba44d930a25da9dab851a9d52982319b653f2b452ee91d7c5af204508'
  })
})

it('accepts a priced partial read only when that scope is declared and keeps complete connectors strict', async () => {
  await expect(
    verifySupplierConnectorLiveRead('restaurant-fixture', partialManifest(), () => true)
  ).resolves.toMatchObject({
    accountKey: 'efe926eba44d930a25da9dab851a9d52982319b653f2b452ee91d7c5af204508'
  })
  await expect(
    verifySupplierConnectorLiveRead(
      'restaurant-fixture',
      pegolottiDeclarativeSupplierManifestSchema.parse(completeDefinition),
      () => true
    )
  ).rejects.toBeInstanceOf(SupplierPortalContractError)
})

it('verifies later catalogue pages and refuses a repeated cursor or an unpriced reference', async () => {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse(completeDefinition)
  portal.catalogue = {
    products: [{ id: 'CAROTTES-1', name: 'Carottes', amountCents: 249, taxBasis: 'HT' }],
    nextCursor: 'second'
  }
  portal.catalogueNext = {
    products: [
      {
        id: 'POMMES-2',
        name: 'Pommes',
        amountCents: 399,
        taxBasis: 'HT',
        minQuantity: 3,
        quantityStep: 3
      }
    ],
    nextCursor: null
  }
  await expect(
    verifySupplierConnectorLiveRead('restaurant-fixture', manifest, () => true)
  ).resolves.toMatchObject({
    catalogueRead: {
      complete: true,
      pages: 2,
      products: 2,
      pricedProducts: 2,
      minimums: 1,
      quantitySteps: 1
    },
    cartRead: true
  })
  portal.catalogueNext = { products: [], nextCursor: 'second' }
  await expect(
    verifySupplierConnectorLiveRead('restaurant-fixture', manifest, () => true)
  ).rejects.toBeInstanceOf(SupplierPortalContractError)
  portal.catalogueNext = { products: [{ id: 'POMMES-2', name: 'Pommes' }], nextCursor: null }
  await expect(
    verifySupplierConnectorLiveRead('restaurant-fixture', manifest, () => true)
  ).rejects.toBeInstanceOf(SupplierPortalContractError)
})

it('refuses an authenticated partial catalogue without an observed product', async () => {
  portal.catalogue = { products: [], nextCursor: null, incomplete: true }
  await expect(
    verifySupplierConnectorLiveRead('restaurant-fixture', partialManifest(), () => true)
  ).rejects.toBeInstanceOf(SupplierPortalContractError)
})

it('refuses a stable public account identifier without positive authentication', async () => {
  portal.authenticated = undefined
  await expect(
    verifySupplierConnectorLiveRead('restaurant-fixture', partialManifest(), () => true)
  ).rejects.toBeInstanceOf(SupplierLoginRequired)
  portal.authenticated = false
  await expect(
    verifySupplierConnectorLiveRead('restaurant-fixture', partialManifest(), () => true)
  ).rejects.toBeInstanceOf(SupplierLoginRequired)
})

it('requires the price and its tax basis on the same identified product', async () => {
  portal.catalogue = {
    products: [
      { id: 'CAROTTES-1', name: 'Carottes', amountCents: null, taxBasis: 'HT' },
      { id: 'POMMES-2', name: 'Pommes', amountCents: 399, taxBasis: null }
    ],
    nextCursor: null,
    incomplete: true
  }
  await expect(
    verifySupplierConnectorLiveRead('restaurant-fixture', partialManifest(), () => true)
  ).rejects.toBeInstanceOf(SupplierPortalContractError)
})

it('refuses a different account observed while reading the catalogue', async () => {
  portal.afterCatalogue = () => {
    portal.accountId = 'account-b'
  }
  await expect(
    verifySupplierConnectorLiveRead('restaurant-fixture', partialManifest(), () => true)
  ).rejects.toBeInstanceOf(SupplierLoginRequired)
})

it('refuses the result after its profile or task authority is revoked', async () => {
  let current = true
  portal.afterCatalogue = () => {
    current = false
  }
  await expect(
    verifySupplierConnectorLiveRead('restaurant-fixture', partialManifest(), () => current)
  ).rejects.toThrow(Error)
})

it('tests declared portal orders before activation and accepts a genuinely empty history', async () => {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
    ...completeDefinition,
    orderSource: 'portal'
  })
  portal.catalogue = {
    products: [{ id: 'CAROTTES-1', name: 'Carottes', amountCents: 249, taxBasis: 'HT' }],
    nextCursor: null
  }
  portal.orders = { unavailable: true }
  await expect(
    verifySupplierConnectorLiveRead('restaurant-fixture', manifest, () => true)
  ).rejects.toBeInstanceOf(SupplierPortalContractError)
  portal.orders = { orders: [] }
  await expect(
    verifySupplierConnectorLiveRead('restaurant-fixture', manifest, () => true)
  ).resolves.toMatchObject({ ordersRead: { listed: 0, detailed: 0, lines: 0, sampled: true } })
})
