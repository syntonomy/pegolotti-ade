import { expect, it, vi } from 'vitest'
import { createDeclarativeSupplierAdapter } from './declarative-supplier-adapter'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'

vi.mock('../../shared/distribution/distribution-policy', () => ({
  distributionChannel: 'mac-app-store'
}))

it('rejects program-bearing connectors before activating the Mac App Store adapter', () => {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Script supplier',
    origin: 'https://script.example.com',
    loginPath: '/login',
    routes: {
      account: '/account',
      catalogue: '/catalogue',
      orders: '/orders',
      cart: '/cart',
      cartMutation: '/cart/lines'
    },
    orderSource: 'portal',
    invoiceImport: { mode: 'manual', reason: 'No portal invoices' },
    programs: { catalogue: { source: 'return {products:[],nextCursor:null}' } },
    recipe: {
      account: { id: 'fixture' },
      catalogueFirst: { products: [], nextCursor: null },
      catalogueNext: { products: [], nextCursor: null },
      orders: { orders: [] },
      cart: [{ lines: [] }, { lines: [] }, { lines: [] }, { lines: [] }, { lines: [] }]
    }
  })
  const read = async () => Response.json({})
  expect(() =>
    createDeclarativeSupplierAdapter('connector-0123456789abcdef', manifest, {
      read,
      readJson: read,
      openLogin: async () => {},
      postJson: async () => Response.json({})
    })
  ).toThrow('cette édition')
})
