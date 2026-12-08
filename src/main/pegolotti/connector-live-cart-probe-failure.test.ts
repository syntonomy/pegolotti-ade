import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type { SupplierCatalogueProduct } from './supplier-adapter'
import { ConnectorRecipeFailure } from './connector-recipe-diagnostic'
import {
  ConnectorLiveCartProbeFailure,
  connectorLiveCartProbeDiagnostic,
  connectorLiveCartProbeFailureReport
} from './connector-live-cart-probe-failure'
import {
  ConnectorLiveCartProbeError,
  connectorLiveCartCatalogueSelectionError,
  summarizeConnectorLiveCartCatalogue
} from './connector-live-cart-probe-error'
import { SupplierPortalContextError } from './supplier-failure-log'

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

it('distinguishes unverified orderable quantities from known quantities on unavailable references', () => {
  const priced = {
    id: 'private-reference',
    name: 'private-product-name',
    amountCents: 153,
    taxBasis: 'HT'
  } as const
  const products: SupplierCatalogueProduct[] = [
    priced,
    { ...priced, id: 'private-second', minQuantity: 2 },
    {
      ...priced,
      id: 'private-unavailable',
      availability: 'unavailable',
      minQuantity: 5,
      quantityStep: 5
    },
    { ...priced, id: 'private-unpriced', amountCents: null, minQuantity: 1, quantityStep: 1 }
  ]
  const diagnostic = connectorLiveCartProbeDiagnostic(
    connectorLiveCartCatalogueSelectionError(summarizeConnectorLiveCartCatalogue(products, 0)),
    'catalogue-read',
    manifest
  )
  expect(diagnostic).toMatchObject({
    phase: 'catalogue-read',
    code: 'quantity-constraints-unverified',
    catalogueRead: {
      productCount: 4,
      minQuantityKnownCount: 3,
      quantityStepKnownCount: 2,
      quantityConstraintsKnownCount: 2,
      orderableQuantityConstraintsKnownCount: 0,
      orderableCount: 2,
      eligibleCount: 0
    }
  })
  expect(JSON.stringify(diagnostic)).not.toContain('private-')
  expect(
    connectorLiveCartCatalogueSelectionError(
      summarizeConnectorLiveCartCatalogue([{ ...priced, availability: 'unavailable' }], 0)
    )
  ).toMatchObject({ code: 'no-orderable-reference' })
  expect(
    connectorLiveCartCatalogueSelectionError(
      summarizeConnectorLiveCartCatalogue([{ ...priced, minQuantity: 2, quantityStep: 2 }], 0)
    )
  ).toMatchObject({ code: 'no-eligible-reference' })
})

it('retains native causes while rejecting raw portal text and forged diagnostic fields', () => {
  const account = new ConnectorLiveCartProbeError('account-changed')
  account.message = 'private-account-identifier'
  expect(
    connectorLiveCartProbeDiagnostic(
      new ConnectorRecipeFailure('account', account),
      'account',
      manifest
    )
  ).toMatchObject({ code: 'account-changed' })
  const context = connectorLiveCartProbeDiagnostic(
    new SupplierPortalContextError('private-session-token'),
    'catalogue-read',
    manifest
  )
  expect(context).toMatchObject({ code: 'portal-context-missing', phase: 'catalogue-read' })
  const forged = connectorLiveCartProbeDiagnostic(
    Object.assign(new Error('private-portal-body'), {
      code: 'account-changed',
      catalogueRead: { productCount: 1, account: 'private-account-identifier' }
    }),
    'catalogue-read',
    manifest
  )
  expect(forged).toMatchObject({ code: 'operation-failed' })
  expect(forged).not.toHaveProperty('catalogueRead')
  expect(
    JSON.stringify([
      connectorLiveCartProbeDiagnostic(account, 'account', manifest),
      context,
      forged
    ])
  ).not.toContain('private-')
})

it('reports completed catalogue coverage separately from a failed cart test without private fields', () => {
  const catalogueRead = {
    complete: true,
    pages: 6,
    products: 42,
    pricedProducts: 42,
    imageUrls: 40,
    minimums: 0,
    quantitySteps: 0,
    stockEvidence: 2,
    accountKey: 'private-account',
    productsRead: [{ name: 'private-product' }]
  }
  const report = connectorLiveCartProbeFailureReport(
    new ConnectorLiveCartProbeFailure(
      { operations: ['read'], restored: true, accountKey: 'private-account' },
      connectorLiveCartProbeDiagnostic(
        new ConnectorLiveCartProbeError('quantity-constraints-unverified'),
        'catalogue-read',
        manifest
      )
    ),
    catalogueRead
  )
  expect(report).toMatchObject({
    code: 'live-cart-test-failed',
    cart: { operations: ['read'], restored: true },
    diagnostic: { code: 'quantity-constraints-unverified' },
    catalogueRead: { complete: true, pages: 6, products: 42, minimums: 0, quantitySteps: 0 }
  })
  expect(report).not.toHaveProperty('liveCart')
  expect(JSON.stringify(report)).not.toContain('private-')
})
