import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { connectorLiveReadDeadline } from './connector-live-read-budget'

function manifest(categories: number, scripted: boolean) {
  return pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Fixture supplier',
    origin: 'https://supplier.example.com',
    loginPath: '/login',
    routes: {
      account: '/account',
      catalogue: '/1-category',
      orders: '/orders',
      cart: '/cart',
      cartMutation: '/cart'
    },
    orderSource: 'portal',
    invoiceImport: { mode: 'manual', reason: 'No invoice area in this fixture.' },
    queryParameters: { catalogueCursor: 'page' },
    htmlDom: { catalogue: true },
    responses: scripted ? undefined : { catalogue: { kind: 'get', path: ['products'] } },
    recipe: {
      account: {},
      catalogueFirst: {},
      catalogueNext: {},
      orders: {},
      cart: [{}, {}, {}, {}, {}]
    },
    prestashopCatalogue: {
      indexPath: '/',
      categoryPaths: Array.from({ length: categories }, (_, index) => `/${index + 1}-category`)
    },
    ...(scripted && {
      programs: { catalogue: { source: 'return {};', reads: [{ path: '/details/:id' }] } }
    })
  })
}

it('allows a complete multi-category scripted scan without removing its absolute deadline', () => {
  expect(connectorLiveReadDeadline(manifest(1, false), 1_000)).toBe(181_000)
  expect(connectorLiveReadDeadline(manifest(1, true), 1_000)).toBe(301_000)
  expect(connectorLiveReadDeadline(manifest(65, false), 1_000)).toBe(821_000)
  expect(connectorLiveReadDeadline(manifest(65, true), 1_000)).toBe(901_000)
  expect(connectorLiveReadDeadline(manifest(256, true), 1_000)).toBe(901_000)
  const partial = pegolottiDeclarativeSupplierManifestSchema.parse({
    ...manifest(65, true),
    mode: 'catalogue-read-only',
    catalogueCoverage: 'partial',
    prestashopAccount: true,
    queryParameters: undefined,
    recipe: { catalogueFirst: {} },
    routes: { account: '/account', catalogue: '/1-category' },
    orderSource: 'invoice',
    checkout: { state: 'unavailable', reason: 'No checkout in this fixture.' }
  })
  expect(connectorLiveReadDeadline(partial, 1_000)).toBe(181_000)
})
