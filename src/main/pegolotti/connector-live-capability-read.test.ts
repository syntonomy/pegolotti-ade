import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type { SupplierAdapter } from './supplier-adapter'
import { readConnectorLiveCapabilities } from './connector-live-capability-read'

it('rejects document read failures reported through a callback while accepting empty orders and invoices', async () => {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Documents de recette',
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
    orderSource: 'portal',
    invoiceImport: { mode: 'portal' }
  })
  let fail = true
  let omitOrders = false
  const adapter: SupplierAdapter = {
    id: 'connector-0123456789abcdef',
    name: 'Documents de recette',
    description: 'Documents de recette',
    async collectDocuments(_revision, context) {
      if (fail) {
        context.reportReadFailure?.('orders', new Error('Fictional document failure'))
      }
      return omitOrders ? { invoices: [] } : { orders: [], invoices: [] }
    }
  }
  await expect(
    readConnectorLiveCapabilities(
      manifest,
      adapter,
      'verified-account',
      undefined,
      () => {},
      Date.now() + 90000
    )
  ).rejects.toThrow('Fictional document failure')
  fail = false
  omitOrders = true
  await expect(
    readConnectorLiveCapabilities(
      manifest,
      adapter,
      'verified-account',
      undefined,
      () => {},
      Date.now() + 90000
    )
  ).rejects.toThrow()
  omitOrders = false
  await expect(
    readConnectorLiveCapabilities(
      manifest,
      adapter,
      'verified-account',
      undefined,
      () => {},
      Date.now() + 90000
    )
  ).resolves.toEqual({
    ordersRead: { listed: 0, detailed: 0, lines: 0, sampled: true },
    invoicesRead: { documents: 0, pdfsVerified: 0, deferredPdfReads: 0, sampled: true }
  })
})
