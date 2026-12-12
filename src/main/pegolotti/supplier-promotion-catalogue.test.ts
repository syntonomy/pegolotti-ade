import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type { SupplierAdapter, SupplierCatalogueProduct } from './supplier-adapter'
import { collectDeclarativePromotions } from './declarative-supplier-promotions'
import { registerInMemorySupplierCatalogue } from './supplier-catalogue-cadence'
import { readConnectorLiveCatalogue } from './connector-live-catalogue-read'
import { readConnectorLiveCapabilities } from './connector-live-capability-read'
import { createConnectorLiveReadBudget } from './connector-live-read-budget'

const fixtureNow = 1_800_000_000_000
beforeEach(() => {
  vi.useFakeTimers({ now: fixtureNow, toFake: ['Date'] })
})
afterEach(() => vi.useRealTimers())

const rice: SupplierCatalogueProduct = {
  id: 'rice',
  name: 'Riz',
  amountCents: 1200,
  taxBasis: 'HT',
  promotion: 'inactive'
}
const flour: SupplierCatalogueProduct = {
  id: 'flour',
  name: 'Farine',
  amountCents: 900,
  taxBasis: 'HT',
  promotion: 'active',
  promotionEvidence: { kind: 'supplier-listing', label: 'Offre du portail' }
}

it('covers a late category and a recognized empty category before establishing offers or their absence', async () => {
  let active = true
  const catalogue: NonNullable<SupplierAdapter['catalogue']> = async (_account, cursor) => {
    const category = cursor === null ? 0 : Number(cursor)
    return {
      products:
        category === 23
          ? [{ ...flour, promotion: active ? 'active' : 'inactive' }]
          : category === 21
            ? []
            : [rice],
      nextCursor: category === 23 ? null : String(category + 1)
    }
  }
  const release = registerInMemorySupplierCatalogue(catalogue)
  const read = () =>
    collectDeclarativePromotions(
      (cursor) => catalogue('fixture-account', cursor),
      'listed',
      new AbortController().signal,
      catalogue
    )
  try {
    expect(await read()).toEqual({
      products: [flour],
      coverage: 'listed',
      observedRegularIds: ['rice']
    })
    active = false
    expect(await read()).toEqual({
      products: [],
      coverage: 'listed',
      observedRegularIds: ['rice', 'flour']
    })
  } finally {
    release()
  }
})

it.each([
  {
    status: 'conflicting',
    first: [flour],
    second: [{ ...flour, promotion: 'inactive' as const }],
    coverage: 'partial',
    regular: []
  },
  {
    status: 'unknown',
    first: [{ ...flour, promotion: null }],
    second: [rice],
    coverage: 'partial',
    regular: ['rice']
  },
  {
    status: 'inactive',
    first: [rice],
    second: [{ ...flour, promotion: 'inactive' as const }],
    coverage: 'listed',
    regular: ['rice', 'flour']
  }
])(
  'keeps $status promotions in the completed live observation without a second scan',
  async (entry) => {
    const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
      version: 1,
      name: 'Catalogue de recette',
      origin: 'https://supplier.example.com',
      loginPath: '/login',
      routes: {
        account: '/account',
        catalogue: '/catalogue',
        orders: '/orders',
        cart: '/cart',
        cartMutation: '/cart/lines'
      },
      invoiceImport: { mode: 'manual', reason: 'Pas de factures dans cette recette.' },
      orderSource: 'invoice',
      promotions: { mode: 'catalogue', coverage: entry.coverage }
    })
    const adapter: SupplierAdapter = {
      id: 'connector-0123456789abcdef',
      name: 'Catalogue de recette',
      description: 'Catalogue de recette',
      async catalogue(_account, cursor) {
        return cursor === null
          ? { products: entry.first, nextCursor: 'second' }
          : { products: entry.second, nextCursor: null }
      },
      async promotions() {
        throw new Error('A later scan is unavailable after the completed catalogue observation')
      }
    }
    const catalogue = await readConnectorLiveCatalogue(
      manifest,
      adapter,
      'fixture-account',
      () => {},
      createConnectorLiveReadBudget(manifest, fixtureNow)
    )
    expect(catalogue.promotions).toEqual({
      products: [],
      coverage: entry.coverage,
      observedRegularIds: entry.regular
    })
    expect(
      await readConnectorLiveCapabilities(
        manifest,
        adapter,
        'fixture-account',
        catalogue.products[0],
        () => {},
        fixtureNow + 90_000,
        undefined,
        catalogue.promotions
      )
    ).toEqual({ promotionsRead: { products: 0, coverage: entry.coverage, sampled: true } })
  }
)
