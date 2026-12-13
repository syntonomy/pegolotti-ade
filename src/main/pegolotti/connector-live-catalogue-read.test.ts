import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  pegolottiDeclarativeSupplierManifestSchema,
  pegolottiOdooSupplierManifestSchema
} from '../../shared/pegolotti-connector-manifest'
import { connectorRecipeFixture } from './connector-recipe-fixture'
import {
  createDeclarativeSupplierAdapter,
  type DeclarativeSupplierTransport
} from './declarative-supplier-adapter'
import { createConnectorProgramFailureObserver } from './connector-program-failure-observer'
import { readConnectorLiveCatalogue } from './connector-live-catalogue-read'
import { readPrestaShopReadOnlyCatalogue } from './prestashop-catalogue-traversal'
import {
  connectorRecipeDiagnostic,
  withConnectorLiveReadStage
} from './connector-recipe-diagnostic'
import type { SupplierAdapter } from './supplier-adapter'
import { SupplierPortalContractError } from './supplier-failure-log'
import { createConnectorLiveReadBudget } from './connector-live-read-budget'
import { odooTestPortal } from './odoo-portal.test-fixture'

const fixtureNow = 1_800_000_000_000
beforeEach(() => {
  vi.useFakeTimers({ now: fixtureNow, toFake: ['Date'] })
})
afterEach(() => vi.useRealTimers())

it('recovers the current SDK cause swallowed as an incomplete native category, including its safe request', async () => {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Catalogue de recette',
    origin: 'https://supplier.example.com',
    loginPath: '/login',
    mode: 'catalogue-read-only',
    catalogueCoverage: 'complete',
    routes: { account: '/account', catalogue: '/10-epicerie' },
    invoiceImport: { mode: 'manual', reason: 'Pas de factures dans cette recette.' },
    orderSource: 'invoice',
    checkout: { state: 'unavailable', reason: 'Lecture seule.' },
    prestashopAccount: true,
    prestashopCatalogue: { indexPath: '/', categoryPaths: ['/10-epicerie'] },
    htmlDom: { catalogue: true },
    queryParameters: { catalogueCursor: 'page' },
    programs: {
      catalogue: {
        source: `broker.read(input.path); broker.read('/api/detail?reference=private-reference'); return {products: [], nextCursor: null};`,
        reads: [{ path: '/api/detail', queryParameters: { reference: null } }]
      }
    },
    recipe: {
      catalogueNext: '<body id="category"></body>',
      catalogueFirst:
        '<body id="category"><script>var prestashop = {"customer":{"is_logged":true,"email":"recipe@merchant.invalid"}};</script></body>'
    }
  })
  const observer = createConnectorProgramFailureObserver()
  const fixture = connectorRecipeFixture(manifest)
  const transport: DeclarativeSupplierTransport = {
    ...fixture.transport,
    onProgramFailure: observer.onProgramFailure,
    readPrestaShopCatalogue: (account, cursor) =>
      readPrestaShopReadOnlyCatalogue(transport, manifest, account, () => {}, cursor)
  }
  const adapter = createDeclarativeSupplierAdapter(
    'connector-0123456789abcdef',
    manifest,
    transport
  )
  const account = await adapter.verifyAccount!()
  const failure = await withConnectorLiveReadStage('catalogue', () =>
    readConnectorLiveCatalogue(
      manifest,
      adapter,
      account,
      () => {},
      createConnectorLiveReadBudget(manifest, fixtureNow),
      observer
    )
  ).catch((error: unknown) => error)
  const diagnostic = connectorRecipeDiagnostic(failure, 'portal')
  expect(diagnostic).toMatchObject({
    stage: 'catalogue',
    code: 'incompatible-response',
    request: {
      role: 'catalogue',
      route: '/api/detail',
      queryKeys: ['reference'],
      failureCode: 'program-broker-rejected'
    }
  })
  expect(JSON.stringify(diagnostic)).not.toContain('private-reference')
})

it('does not rethrow an SDK failure from a previous or different read as the current incomplete catalogue cause', async () => {
  const observer = createConnectorProgramFailureObserver()
  observer.onProgramFailure('catalogue', new SupplierPortalContractError('Old SDK failure'))
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Catalogue de recette',
    origin: 'https://supplier.example.com',
    loginPath: '/login',
    routes: {
      account: '/account',
      catalogue: '/catalogue',
      orders: '/orders',
      invoices: '/invoices',
      invoicePdf: '/invoice-pdf',
      cart: '/cart',
      cartMutation: '/cart/lines'
    },
    orderSource: 'portal'
  })
  const adapter: SupplierAdapter = {
    id: 'connector-0123456789abcdef',
    name: 'Catalogue de recette',
    description: 'Catalogue de recette',
    async catalogue() {
      observer.onProgramFailure(
        'account',
        new SupplierPortalContractError('Different role failure')
      )
      return { products: [], nextCursor: null, incomplete: true }
    }
  }
  const failure = await withConnectorLiveReadStage('catalogue', () =>
    readConnectorLiveCatalogue(
      manifest,
      adapter,
      'fixture',
      () => {},
      createConnectorLiveReadBudget(manifest, fixtureNow),
      observer
    )
  ).catch((error: unknown) => error)
  expect(connectorRecipeDiagnostic(failure, 'portal')).toMatchObject({
    stage: 'catalogue',
    message: 'La première page du catalogue est incomplète.'
  })
  expect(connectorRecipeDiagnostic(failure, 'portal')).not.toHaveProperty('request')
})

it('keeps reading a slow Odoo catalogue while each page still arrives within its extension', async () => {
  const manifest = pegolottiOdooSupplierManifestSchema.parse({
    ...odooTestPortal,
    version: 2,
    protocol: 'odoo-website-sale',
    orderSource: 'invoice',
    invoiceIssuer: odooTestPortal.name,
    checkout: { state: 'unavailable', reason: 'Lecture seule.' }
  })
  const adapter: SupplierAdapter = {
    id: 'connector-0123456789abcdef',
    name: 'Bullay’s',
    description: 'Bullay’s',
    async catalogue(_account, cursor) {
      vi.setSystemTime(Date.now() + 15_000)
      const page = cursor === null ? 1 : Number(cursor)
      return {
        products: [
          {
            id: `ref-${page}`,
            name: `Article ${page}`,
            amountCents: 100,
            taxBasis: 'HT'
          }
        ],
        nextCursor: page < 15 ? String(page + 1) : null
      }
    }
  }
  const catalogue = await readConnectorLiveCatalogue(
    manifest,
    adapter,
    'fixture',
    () => {},
    createConnectorLiveReadBudget(manifest, fixtureNow)
  )
  expect(catalogue.proof).toMatchObject({ complete: true, pages: 15, products: 15 })
  expect(Date.now()).toBe(fixtureNow + 225_000)
})
