import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type { SupplierAdapter } from './supplier-adapter'
import {
  readConnectorLiveCapabilities,
  withConnectorLiveReadDeadline
} from './connector-live-capability-read'
import { connectorRecipeDiagnostic } from './connector-recipe-diagnostic'
import { SupplierPortalContractError } from './supplier-failure-log'

const fixtureNow = 1_800_000_000_000
beforeEach(() => {
  vi.useFakeTimers({ now: fixtureNow, toFake: ['Date'] })
})
afterEach(() => vi.useRealTimers())

it('distinguishes a native live-read deadline from an incompatible supplier response, regardless of message text', async () => {
  const deadline = await withConnectorLiveReadDeadline(0, async () => 'unreachable').catch(
    (error: unknown) => connectorRecipeDiagnostic(error, 'portal')
  )
  expect(deadline).toMatchObject({ stage: 'portal', code: 'live-read-budget-exceeded' })
  expect(
    connectorRecipeDiagnostic(
      new SupplierPortalContractError('La recette réelle du fournisseur a dépassé son budget.'),
      'portal'
    )
  ).toMatchObject({ stage: 'portal', code: 'incompatible-response' })
})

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
  const failure = await readConnectorLiveCapabilities(
    manifest,
    adapter,
    'verified-account',
    undefined,
    () => {},
    fixtureNow + 90000
  ).catch((error: unknown) => connectorRecipeDiagnostic(error, 'portal'))
  expect(failure).toMatchObject({ stage: 'orders', code: 'operation-failed' })
  expect(JSON.stringify(failure)).not.toContain('Fictional document failure')
  fail = false
  omitOrders = true
  await expect(
    readConnectorLiveCapabilities(
      manifest,
      adapter,
      'verified-account',
      undefined,
      () => {},
      fixtureNow + 90000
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
      fixtureNow + 90000
    )
  ).resolves.toEqual({
    ordersRead: { listed: 0, detailed: 0, lines: 0, sampled: true },
    invoicesRead: { documents: 0, pdfsVerified: 0, deferredPdfReads: 0, sampled: true }
  })
})
