import { beforeEach, expect, it, vi } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { pegolottiConnectorRecipeDiagnosticSchema } from '../../shared/pegolotti-connector-recipe-diagnostic'
import type { SupplierCatalogueProduct } from './supplier-adapter'
import { verifySupplierConnectorLiveRead } from './supplier-connectors'
import { connectorRecipeDiagnostic } from './connector-recipe-diagnostic'

const portal = vi.hoisted((): { products: SupplierCatalogueProduct[] } => ({ products: [] }))
vi.mock('./supplier-connector-factory', () => ({
  createSupplierConnector: () => ({
    session: { close() {} },
    adapter: {
      id: 'connector-0123456789abcdef',
      name: 'Fixture',
      description: '',
      verifyAccount: async () => 'same-account',
      catalogue: async (_account: string, cursor: string | null) =>
        cursor === null
          ? { products: portal.products.slice(0, 2), nextCursor: 'second' }
          : { products: portal.products.slice(2), nextCursor: null },
      cart: {
        read: async () => ({ supplierId: 'connector-0123456789abcdef', lines: [], totalCents: 0 })
      },
      promotions: async () => {
        throw new Error('A second promotion scan must not replace the completed catalogue evidence')
      }
    }
  })
}))

function manifest(coverage: 'listed' | 'partial' | 'unavailable') {
  return pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Fixture',
    origin: 'https://supplier.example.com',
    loginPath: '/login',
    routes: {
      account: '/account',
      catalogue: '/catalogue',
      orders: '/orders',
      cart: '/cart',
      cartMutation: '/cart/lines'
    },
    invoiceImport: { mode: 'manual', reason: 'Pas de factures.' },
    orderSource: 'invoice',
    promotions:
      coverage === 'unavailable'
        ? { mode: 'unavailable', reason: 'Pas de promotions annoncées.' }
        : { mode: 'catalogue', coverage }
  })
}

beforeEach(() => {
  portal.products = [
    {
      id: 'active-1',
      name: 'Produit en offre',
      amountCents: 100,
      taxBasis: 'HT',
      promotion: 'active'
    },
    {
      id: 'regular-2',
      name: 'Produit au tarif normal',
      amountCents: 200,
      taxBasis: 'HT',
      promotion: 'inactive'
    },
    {
      id: 'unknown-3',
      name: 'Produit à examiner',
      amountCents: 300,
      taxBasis: 'HT',
      promotion: null
    },
    {
      id: 'private@example.com',
      name: 'private-customer',
      amountCents: 400,
      taxBasis: 'HT',
      promotion: null
    }
  ]
})

it('rejects a promised complete promotion scan with precise counts and safe examples from the same live catalogue', async () => {
  const failure = await verifySupplierConnectorLiveRead(
    'fixture',
    manifest('listed'),
    () => true
  ).catch((error: unknown) => connectorRecipeDiagnostic(error, 'portal'))
  expect(failure).toMatchObject({
    stage: 'promotions',
    code: 'promotion-coverage-incomplete',
    expected: { coverage: 'listed' },
    actual: {
      coverage: 'partial',
      activeCount: 1,
      regularCount: 1,
      unknownCount: 2,
      totalCount: 4,
      unknownExamples: ['unknown-3']
    }
  })
  expect(pegolottiConnectorRecipeDiagnosticSchema.safeParse(failure).success).toBe(true)
  expect(JSON.stringify(failure)).not.toContain('private@example.com')
  expect(JSON.stringify(failure)).not.toContain('private-customer')
})

it('accepts a complete promotion scan only after every reference has an established state', async () => {
  portal.products = portal.products.map((product) =>
    product.promotion === null ? { ...product, promotion: 'inactive' } : product
  )
  await expect(
    verifySupplierConnectorLiveRead('fixture', manifest('listed'), () => true)
  ).resolves.toMatchObject({
    catalogueRead: { complete: true, pages: 2, products: 4 },
    promotionsRead: { products: 1, coverage: 'listed' }
  })
})

it.each([false, true])(
  'keeps an explicitly partial scan partial even when all reference states are known: %s',
  async (known) => {
    if (known) {
      portal.products = portal.products.map((product) =>
        product.promotion === null ? { ...product, promotion: 'inactive' } : product
      )
    }
    await expect(
      verifySupplierConnectorLiveRead('fixture', manifest('partial'), () => true)
    ).resolves.toMatchObject({
      promotionsRead: { products: 1, coverage: 'partial' }
    })
    if (!known) {
      expect(portal.products[2]?.promotion).toBeNull()
      expect(portal.products[3]?.promotion).toBeNull()
    }
  }
)

it('refuses to remove promotion support while active offers are present in the authenticated catalogue', async () => {
  const failure = await verifySupplierConnectorLiveRead(
    'fixture',
    manifest('unavailable'),
    () => true
  ).catch((error: unknown) => connectorRecipeDiagnostic(error, 'portal'))
  expect(failure).toMatchObject({
    stage: 'promotions',
    code: 'observed-capability-omitted',
    issues: [{ path: ['promotions'] }]
  })
})
