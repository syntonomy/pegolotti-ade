import { beforeEach, expect, it, vi } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type { SupplierPortalPolicy } from './supplier-portal-browser-policy'
import type * as pdfClient from '../google/google-pdf-text-client'
import type * as workerThreadChildProcess from '../worker-thread-child-process/worker-thread-child-process'
import { createDeclarativeSupplierSession } from './declarative-supplier-session'
import { verifySupplierConnectorLiveRead } from './supplier-connectors'
import { runPegolottiConnectorRecipe } from './connector-recipe'
import { createDeclarativeSupplierAdapter } from './declarative-supplier-adapter'
import { SupplierLoginRequired } from './supplier-adapter'
import { SupplierPortalContractError } from './supplier-failure-log'

const portal = vi.hoisted(() => ({
  account: 'restaurant.fixture@example.invalid',
  authenticated: true,
  indexAccount: 'restaurant.fixture@example.invalid',
  indexLink: '<a href="/10-commander">Commander</a>',
  price: '249',
  afterCatalogue: () => {}
}))
vi.mock('./supplier-portal-session', async () => ({
  ...(await import('./supplier-portal-origin')),
  SupplierPortalSession: class {
    protected readonly lifetime = new AbortController()
    constructor(
      _profileId: string,
      private readonly policy: SupplierPortalPolicy
    ) {}
    async read(value: string) {
      const url = this.policy.readUrl(new URL(value, this.policy.origin).href)
      if (!url) {
        throw new Error('Supplier read refused by native policy')
      }
      const marker = (email: string) =>
        `<script>var prestashop = ${JSON.stringify({ customer: { is_logged: portal.authenticated, email } })};</script>`
      const html =
        url.pathname === '/compte'
          ? `<body id="my-account">${marker(portal.account)}</body>`
          : url.pathname === '/'
            ? `<body id="index">${marker(portal.indexAccount)}<nav id="top-menu">${portal.indexLink}</nav></body>`
            : url.pathname === '/10-commander'
              ? `<body id="category">${marker(portal.account)}<article data-id="CAR-1" data-name="Carottes" data-cents="${portal.price}"></article></body>`
              : undefined
      if (!html) {
        throw new Error('Unobserved supplier route')
      }
      const response = new Response(html, { headers: { 'content-type': 'text/html' } })
      Object.defineProperty(response, 'url', { value: url.href })
      if (url.pathname === '/10-commander') {
        portal.afterCatalogue()
      }
      return response
    }
    readJson(value: string) {
      return this.read(value)
    }
    async openLogin() {
      throw new Error('Live-read verification cannot open login')
    }
    async postJson() {
      throw new Error('Read-only catalogue cannot write')
    }
    async confirmLoginDestination() {}
    close() {
      this.lifetime.abort()
    }
  }
}))
vi.mock('../google/google-pdf-text-client', async (original) => ({
  ...(await original<typeof pdfClient>()),
  pdfTextViaWorker: (await import('../google/google-pdf-text')).pdfText
}))
vi.mock('../worker-thread-child-process/worker-thread-child-process', async (original) => ({
  ...(await original<typeof workerThreadChildProcess>()),
  canSpawnOnWorkerThread: () => false
}))

const definition = {
  version: 1,
  name: 'Fournisseur PrestaShop fictif',
  origin: 'https://supplier.example.com',
  loginPath: '/compte',
  mode: 'catalogue-read-only',
  catalogueCoverage: 'partial',
  routes: { account: '/compte', catalogue: '/10-commander' },
  prestashopAccount: true,
  prestashopCatalogue: { indexPath: '/', categoryPaths: ['/10-commander'] },
  invoiceImport: { mode: 'manual', reason: 'Seule la lecture du catalogue est vérifiée.' },
  orderSource: 'invoice',
  checkout: { state: 'unavailable', reason: 'Aucun parcours de commande vérifié.' },
  htmlDom: { catalogue: true },
  responses: {
    catalogue: {
      kind: 'record',
      fields: {
        products: {
          kind: 'list',
          selector: { tag: 'article' },
          item: {
            kind: 'record',
            fields: {
              id: { kind: 'element', take: 'attribute', attribute: 'data-id' },
              name: { kind: 'element', take: 'attribute', attribute: 'data-name' },
              amountCents: {
                kind: 'element',
                take: 'attribute',
                attribute: 'data-cents',
                convert: 'number'
              },
              taxBasis: { kind: 'literal', value: 'HT' }
            }
          }
        },
        nextCursor: { kind: 'literal', value: null }
      }
    }
  },
  recipe: {
    catalogueFirst:
      '<body id="category"><script>var prestashop = {"customer":{"is_logged":true,"email":"recipe@merchant.invalid"}};</script><article data-id="rice-5" data-name="Riz basmati" data-cents="2100"></article></body>'
  }
}
const manifest = () => pegolottiDeclarativeSupplierManifestSchema.parse(definition)

beforeEach(() => {
  portal.account = 'restaurant.fixture@example.invalid'
  portal.indexAccount = 'restaurant.fixture@example.invalid'
  portal.authenticated = true
  portal.indexLink = '<a href="/10-commander">Commander</a>'
  portal.price = '249'
  portal.afterCatalogue = () => {}
})

it('proves a native authenticated partial catalogue without authorizing direct category reads or purchases', async () => {
  const candidate = manifest()
  await expect(runPegolottiConnectorRecipe(candidate)).resolves.toMatchObject({
    scope: 'catalogue-read-only',
    catalogueCoverage: 'partial',
    cart: [],
    orders: 'invoice'
  })
  await expect(
    verifySupplierConnectorLiveRead('restaurant', candidate, () => true)
  ).resolves.toHaveProperty('accountKey')
  const session = createDeclarativeSupplierSession(
    'restaurant',
    'connector-0123456789abcdef',
    candidate
  )
  try {
    await expect(session.read('/10-commander')).rejects.toThrow()
    const adapter = createDeclarativeSupplierAdapter(
      'connector-0123456789abcdef',
      candidate,
      session
    )
    const key = await adapter.verifyAccount!()
    await expect(adapter.catalogue!(key, null)).resolves.toMatchObject({
      products: [{ id: 'CAR-1', name: 'Carottes', amountCents: 249, taxBasis: 'HT' }],
      nextCursor: null,
      incomplete: true,
      partialReason: 'portal-limit'
    })
    expect(adapter.cart).toBeUndefined()
    expect(adapter.orderHistory).toBe(false)
    await expect(session.read('/10-commander')).rejects.toThrow()
  } finally {
    session.close()
  }
})

it('refuses an unobserved or non-GET category before any category is read', async () => {
  portal.indexLink = '<a href="/10-commander" data-method="POST">Commander</a>'
  await expect(
    verifySupplierConnectorLiveRead('restaurant', manifest(), () => true)
  ).rejects.toBeInstanceOf(SupplierPortalContractError)
  portal.indexLink = '<a href="/11-desserts">Desserts</a>'
  await expect(
    verifySupplierConnectorLiveRead('restaurant', manifest(), () => true)
  ).rejects.toBeInstanceOf(SupplierPortalContractError)
})

it('refuses anonymous or different accounts in the protected index and after catalogue collection', async () => {
  portal.authenticated = false
  await expect(
    verifySupplierConnectorLiveRead('restaurant', manifest(), () => true)
  ).rejects.toBeInstanceOf(SupplierLoginRequired)
  portal.authenticated = true
  portal.indexAccount = 'another.fixture@example.invalid'
  await expect(
    verifySupplierConnectorLiveRead('restaurant', manifest(), () => true)
  ).rejects.toBeInstanceOf(SupplierLoginRequired)
  portal.indexAccount = portal.account
  portal.afterCatalogue = () => {
    portal.account = 'another.fixture@example.invalid'
  }
  await expect(
    verifySupplierConnectorLiveRead('restaurant', manifest(), () => true)
  ).rejects.toBeInstanceOf(SupplierLoginRequired)
})

it('rejects unusable prices and refuses extra portal capabilities on the partial native contract', async () => {
  portal.price = 'not-a-price'
  await expect(
    verifySupplierConnectorLiveRead('restaurant', manifest(), () => true)
  ).rejects.toBeInstanceOf(SupplierPortalContractError)
  for (const extra of [
    { routes: { ...definition.routes, cart: '/panier' } },
    { prestashopDocuments: true },
    { prestashopCart: true },
    { queryParameters: { catalogueCursor: 'page' } },
    { prestashopAccount: undefined },
    { recipe: { ...definition.recipe, account: { authenticated: true } } }
  ]) {
    expect(
      pegolottiDeclarativeSupplierManifestSchema.safeParse({ ...definition, ...extra }).success
    ).toBe(false)
  }
})
