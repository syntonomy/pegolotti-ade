import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { pegolottiConnectorLiveReadProofSchema } from '../../shared/pegolotti-connector-recipe-proof'
import { connectorAuthoringCoverage } from './connector-authoring-coverage'

it('reports native order rules with separate scopes and sources without inventing checkout or invoice support', () => {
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
    orderSource: 'portal',
    invoiceImport: { mode: 'manual', reason: 'Pas de PDF déclaré.' }
  })
  const live = pegolottiConnectorLiveReadProofSchema.parse({
    accountKey: 'fixture',
    orderRequirements: [
      {
        id: 'terms',
        kind: 'minimum-amount',
        minimumCents: 5000,
        currency: 'EUR',
        taxBasis: null,
        scope: { kind: 'cart' },
        sourceUrl: 'https://supplier.example.com/terms'
      },
      {
        id: 'category',
        kind: 'minimum-amount',
        minimumCents: 5000,
        currency: 'EUR',
        taxBasis: null,
        scope: { kind: 'category', category: 'Épicerie' },
        sourceUrl: 'https://supplier.example.com/cart?token=private-value'
      }
    ]
  })
  const coverage = connectorAuthoringCoverage(manifest, [], undefined, live)
  expect(coverage.find((row) => row.capability === 'orderRequirements')).toMatchObject({
    state: 'verified',
    source: 'native-live-read',
    requirements: [
      {
        id: 'terms',
        minimumCents: 5000,
        scope: { kind: 'cart' },
        sourceUrl: 'https://supplier.example.com/terms'
      },
      {
        id: 'category',
        minimumCents: 5000,
        scope: { kind: 'category', category: 'Épicerie' },
        sourceUrl: 'https://supplier.example.com/cart'
      }
    ]
  })
  expect(coverage.find((row) => row.capability === 'checkout')).toMatchObject({
    state: 'not-discovered'
  })
  expect(coverage.find((row) => row.capability === 'invoices')).toMatchObject({
    state: 'not-discovered'
  })
  expect(JSON.stringify(coverage)).not.toContain('private-value')
  const observed = connectorAuthoringCoverage(
    manifest,
    [],
    {
      prestashop: [{ accountPath: '/account', historyPath: '/orders' }],
      invoices: false,
      invoiceUnavailableReason: 'disabled-by-supplier'
    },
    live
  )
  expect(observed.find((row) => row.capability === 'invoices')).toMatchObject({
    state: 'unsupported',
    source: '/orders'
  })
})
