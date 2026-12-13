import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from './pegolotti-connector-manifest'

const manifest = {
  version: 1,
  name: 'Fournisseur natif',
  origin: 'https://supplier.example.com',
  loginPath: '/connexion',
  routes: {
    account: '/compte',
    catalogue: '/10-produits',
    orders: '/commandes',
    cart: '/panier',
    cartMutation: '/panier'
  },
  orderSource: 'portal',
  invoiceImport: { mode: 'manual', reason: 'Les factures ne sont pas publiées.' },
  prestashopDocuments: true,
  prestashopCart: true,
  cartVariants: { mode: 'unavailable', reason: 'Aucune variante publiée.' },
  prestashopCatalogue: { indexPath: '/', categoryPaths: ['/10-produits'] },
  queryParameters: { catalogueCursor: 'page' },
  htmlDom: { catalogue: true },
  programs: {
    catalogue: { source: 'return JSON.parse(broker.read(input.path).body);' }
  },
  recipe: { catalogueFirst: '{}', catalogueNext: '{}' }
}

it('accepts a generated catalogue extractor with the required native PrestaShop HTML flag', () => {
  expect(pegolottiDeclarativeSupplierManifestSchema.safeParse(manifest).success).toBe(true)
})

it('still requires an extractor when HTML is declared without a program or projection', () => {
  const result = pegolottiDeclarativeSupplierManifestSchema.safeParse({
    ...manifest,
    programs: undefined
  })
  expect(result.success).toBe(false)
  if (!result.success) {
    expect(result.error.issues.map(({ path }) => path)).toContainEqual(['htmlDom', 'catalogue'])
  }
})

it.each([
  { responses: { catalogue: { kind: 'get', path: [] } } },
  { htmlJson: { catalogue: 'products' } },
  {
    renderedNetwork: {
      catalogue: { pagePath: '/10-produits', responsePath: '/api/products' }
    }
  }
])('rejects transformations or competing sources ignored by a programmed role: %j', (conflict) => {
  const result = pegolottiDeclarativeSupplierManifestSchema.safeParse({ ...manifest, ...conflict })
  expect(result.success).toBe(false)
  if (!result.success) {
    expect(result.error.issues.map(({ path }) => path)).toContainEqual(['programs', 'catalogue'])
  }
})
