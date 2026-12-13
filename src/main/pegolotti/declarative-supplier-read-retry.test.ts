import { expect, it } from 'vitest'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { canRetryDeclarativeSupplierRead } from './declarative-supplier-read-retry'

const manifest: PegolottiDeclarativeSupplierManifest = {
  version: 1,
  name: 'Fournisseur de recette',
  origin: 'https://supplier.example.com',
  loginPath: '/compte',
  mode: 'catalogue-read-only',
  catalogueCoverage: 'complete',
  routes: { account: '/api/me', catalogue: '/3-boissons' },
  invoiceImport: { mode: 'manual', reason: 'Pas de factures dans cette recette.' },
  orderSource: 'invoice',
  checkout: { state: 'unavailable', reason: 'Lectures seules.' },
  prestashopAccount: true,
  prestashopCatalogue: { indexPath: '/', categoryPaths: ['/3-boissons'] },
  htmlDom: { catalogue: true },
  queryParameters: { catalogueCursor: 'page' },
  recipe: { catalogueFirst: '<html></html>', catalogueNext: '<html></html>' }
}

it('selects known read routes while refusing order creation, authentication and unsafe product parents', () => {
  const allowed = (path: string) =>
    canRetryDeclarativeSupplierRead(
      {
        ...manifest,
        routes: { ...manifest.routes, account: new URL(path, manifest.origin).pathname }
      },
      new URL(path, manifest.origin)
    )
  expect(allowed('/api/me')).toBe(true)
  expect(allowed('/3-boissons?page=2')).toBe(true)
  expect(allowed('/boissons/1978-soda.html')).toBe(true)
  expect(allowed('/compte')).toBe(false)
  expect(allowed('/Order/New')).toBe(false)
  expect(allowed('/Orders/NewOrder')).toBe(false)
  expect(allowed('/NouvelleCommande')).toBe(false)
  expect(allowed('/CreateDraft')).toBe(false)
  expect(allowed('/new-order')).toBe(false)
  expect(allowed('/nouvelle-commande')).toBe(false)
  expect(allowed('/draft')).toBe(false)
  expect(allowed('/brouillon')).toBe(false)
  expect(allowed('/delete/1978-kit.html')).toBe(false)
  expect(allowed('/3-boissons?controller=authentication')).toBe(false)
  expect(
    canRetryDeclarativeSupplierRead(
      { ...manifest, routes: { ...manifest.routes, cart: '/api/me' } },
      new URL('/api/me', manifest.origin)
    )
  ).toBe(false)
  expect(
    canRetryDeclarativeSupplierRead(
      { ...manifest, checkout: { state: 'supported', reviewPath: '/api/me', cartPath: '/panier' } },
      new URL('/api/me', manifest.origin)
    )
  ).toBe(false)
})
