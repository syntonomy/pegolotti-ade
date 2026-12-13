import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { createDeclarativeSupplierAdapter } from './declarative-supplier-adapter'

function accountAdapter(authenticated?: boolean) {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Compte programmé',
    origin: 'https://supplier.example.com',
    loginPath: '/login',
    routes: {
      account: '/account',
      catalogue: '/products',
      orders: '/orders',
      cart: '/cart',
      cartMutation: '/cart/lines'
    },
    orderSource: 'portal',
    invoiceImport: { mode: 'manual', reason: 'Aucune facture disponible' },
    programs: { account: { source: 'return JSON.parse(broker.read(input.path).body);' } },
    recipe: {
      account: { id: 'fixture' },
      catalogueFirst: { products: [], nextCursor: null },
      catalogueNext: { products: [], nextCursor: null },
      orders: { orders: [] },
      cart: [{ lines: [] }, { lines: [] }, { lines: [] }, { lines: [] }, { lines: [] }]
    }
  })
  const read = async () =>
    Response.json({ id: 'merchant', ...(authenticated !== undefined && { authenticated }) })
  return createDeclarativeSupplierAdapter('connector-0123456789abcdef', manifest, {
    read,
    readJson: read,
    openLogin: async () => {},
    postJson: async () => Response.json({})
  })
}

it('requires an explicit positive authentication result from a generated account program', async () => {
  await expect(accountAdapter().verifyAccount!()).rejects.toThrow()
  await expect(accountAdapter(false).verifyAccount!()).rejects.toThrow()
  await expect(accountAdapter(true).verifyAccount!()).resolves.toMatch(/^[a-f0-9]{64}$/)
})
