import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { repairableConnectorIncident } from './connector-repair-task'
import { connectorRecipeFixture } from './connector-recipe-fixture'
import { createDeclarativeSupplierAdapter } from './declarative-supplier-adapter'
import { requireSupplierResponse } from './declarative-supplier-response'
import { PegolottiService } from './index'
import { PegolottiLogStore } from './pegolotti-logs'
import {
  SupplierPaginationError,
  SupplierPortalHttpError,
  SupplierPortalTransportError,
  supplierFailureLog
} from './supplier-failure-log'
import { SupplierStorage } from './supplier-storage'

it('keeps HTTP negotiation and access refusals separate from successful but incompatible payloads', () => {
  expect(supplierFailureLog(new SupplierPortalHttpError('Not Acceptable', 406))).toEqual({
    code: 'operation-failed',
    httpStatus: 406
  })
  expect(() => requireSupplierResponse(new Response(null, { status: 403 }))).toThrow(
    SupplierPortalHttpError
  )
  expect(supplierFailureLog(new SupplierPortalHttpError('Forbidden', 403))).toEqual({
    code: 'portal-access-denied',
    httpStatus: 403
  })
})

it('keeps the same document run across portal delay, timeout and reauthentication in an isolated dynamic connector', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-document-recovery-retry-'))
  vi.useFakeTimers({ toFake: ['Date'] })
  let service: PegolottiService | undefined
  try {
    const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
      version: 1,
      name: 'Grossiste de recette',
      origin: 'https://achats.example.com',
      loginPath: '/compte',
      orderSource: 'portal',
      routes: {
        account: '/api/me',
        catalogue: '/api/catalogue',
        invoices: '/api/invoices',
        invoicePdf: '/api/invoice/pdf',
        orders: '/api/orders',
        cart: '/api/cart',
        cartMutation: '/api/cart/lines'
      }
    })
    const id = 'connector-9000000000000001'
    const { transport } = connectorRecipeFixture(manifest)
    let useOriginalAccount = true
    let readOrders = async (): Promise<Response> => Response.json({ purchases: [] })
    const orderRequests = vi.fn(async () => readOrders())
    const supplier = createDeclarativeSupplierAdapter(id, manifest, {
      ...transport,
      readJson: (path) => {
        if (path === '/api/me') {
          return useOriginalAccount
            ? transport.readJson(path)
            : Promise.resolve(Response.json({ id: 'different-account', authenticated: true }))
        }
        if (path !== '/api/orders') {
          throw new Error('Unexpected portal read in document recovery')
        }
        return orderRequests()
      },
      read: async () => {
        throw new Error('Unexpected file or catalogue read in order recovery')
      },
      postJson: async () => {
        throw new Error('Unexpected cart mutation')
      }
    })
    const logs = new PegolottiLogStore(root, 'fixture-r06')
    const work = 'repair-dynamic-orders'
    const resume = async () => service!.resumeSupplierDocuments(id, work, 'orders')
    const store = new SupplierStorage(root, [supplier])
    const account = await supplier.verifyAccount!()
    store.bindAccount(id, account)
    const deadline = '2099-01-01T00:00:00.000Z'
    vi.setSystemTime(new Date('2026-11-20T07:00:00.000Z'))
    service = new PegolottiService(root, [supplier], undefined, logs.report)
    await expect(resume()).resolves.toBe('settled')
    expect(
      logs.automaticIncidents('2026-11-20T00:00:00.000Z').filter(repairableConnectorIncident)
    ).toMatchObject([
      { supplierId: id, operation: 'orders', code: 'incompatible-response', runId: work }
    ])

    const pending = 'repair-activated-orders'
    const retry = async () => service!.resumeSupplierDocuments(id, pending, 'orders')
    store.setMonitoring(id, true, deadline)
    readOrders = async () => new Response(null, { status: 429, headers: { 'retry-after': '175' } })
    await expect(retry()).resolves.toEqual({ kind: 'until', retryAt: '2026-11-20T07:02:55.000Z' })
    const before = await service.readSupplierRun(id, pending)
    expect(before).toMatchObject({
      id: pending,
      status: 'failed',
      startedAt: '2026-11-20T07:00:00.000Z'
    })
    service.stop()
    service = new PegolottiService(root, [supplier], undefined, logs.report, async () => {
      await expect(retry()).resolves.toBe('settled')
    })
    await expect(retry()).resolves.toEqual({ kind: 'until', retryAt: '2026-11-20T07:02:55.000Z' })
    expect(orderRequests).toHaveBeenCalledTimes(2)

    vi.setSystemTime(new Date('2026-11-20T07:02:55.000Z'))
    readOrders = async () => {
      throw new SupplierPortalTransportError('Le portail ne répond pas.')
    }
    await expect(retry()).resolves.toEqual({ kind: 'until', retryAt: '2026-11-20T07:07:55.000Z' })
    vi.setSystemTime(new Date('2026-11-20T07:07:55.000Z'))
    readOrders = async () => {
      throw new SupplierPaginationError('Une nouvelle commande a déplacé la pagination.')
    }
    await expect(retry()).resolves.toEqual({ kind: 'until', retryAt: '2026-11-20T07:12:55.000Z' })
    vi.setSystemTime(new Date('2026-11-20T07:12:55.000Z'))
    readOrders = async () => {
      const redirected = new Response('<form></form>', { headers: { 'content-type': 'text/html' } })
      Object.defineProperty(redirected, 'url', { value: 'https://achats.example.com/compte' })
      return redirected
    }
    await expect(retry()).resolves.toEqual({ kind: 'login' })
    expect((await service.snapshot()).suppliers[0]).toMatchObject({
      connectionStatus: 'needs_login'
    })
    const pausedRequests = orderRequests.mock.calls.length
    await expect(retry()).resolves.toEqual({ kind: 'login' })
    expect(orderRequests).toHaveBeenCalledTimes(pausedRequests)

    useOriginalAccount = false
    await service.restoreSupplierConnection(id)
    await expect(retry()).resolves.toEqual({ kind: 'login' })
    expect(orderRequests).toHaveBeenCalledTimes(pausedRequests)
    useOriginalAccount = true
    readOrders = () => transport.readJson('/api/orders')
    await service.restoreSupplierConnection(id)
    expect((await service.snapshot()).orders).toMatchObject([
      { supplierId: id, reference: 'BC-71' }
    ])
    expect(await service.readSupplierRunHistory(id)).toMatchObject([
      { id: pending, status: 'done', startedAt: before?.startedAt },
      { id: work, status: 'failed' }
    ])
    expect(store.scheduled()).toEqual([{ id, nextRunAt: deadline }])
    expect(() => store.bindAccount(id, account, true)).not.toThrow()
    // The completed order read closes the earlier incident, so it no longer asks for a repair.
    expect(
      logs.automaticIncidents('2026-11-20T00:00:00.000Z').filter(repairableConnectorIncident)
    ).toEqual([])
    expect(logs.list({ operation: 'orders', resolution: 'resolved' }).items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'incompatible-response', runId: work })
      ])
    )
    expect(logs.list({ operation: 'orders', category: 'warning' }).items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'temporary-unavailable',
          httpStatus: 429,
          retryAt: '2026-11-20T07:02:55.000Z',
          runId: pending
        }),
        expect.objectContaining({
          code: 'temporary-unavailable',
          httpStatus: null,
          runId: pending
        }),
        expect.objectContaining({ code: 'pagination-inconsistent', runId: pending })
      ])
    )
  } finally {
    service?.stop()
    vi.useRealTimers()
    await rm(root, { recursive: true, force: true })
  }
})
