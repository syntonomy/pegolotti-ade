import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { PegolottiService } from './index'
import Database from '../sqlite/sync-database'
import { SupplierCatalogueProducts } from './supplier-catalogue-products'
import { writeSupplierOrders } from './supplier-orders'
import type { SupplierOrder } from './supplier-adapter'
import type { RpcContext } from '../runtime/rpc/core'
import { RpcDispatcher } from '../runtime/rpc/dispatcher'
import {
  bindPegolottiMobileSuppliers,
  PEGOLOTTI_MOBILE_METHODS
} from '../runtime/rpc/methods/pegolotti-mobile'

it('serves browser-only pages from the correct supplier and leaves portal links on the desktop', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-web-records-'))
  const service = new PegolottiService(root, [
    {
      id: 'halal-food-service',
      name: 'Halal Food Service',
      orderSource: 'portal',
      description: ''
    },
    { id: 'metro', name: 'METRO', orderSource: 'invoice', description: '' },
    { id: 'demo-grossiste', name: 'Demo', orderSource: 'portal', description: '' }
  ])
  try {
    await service.ready
    const db = new Database(join(root, 'suppliers.sqlite3'))
    try {
      const order: SupplierOrder = {
        id: 'same-id',
        reference: 'HFS-23',
        orderedOn: '2026-10-24',
        status: null,
        totalCents: 649,
        currency: 'EUR',
        detailsStatus: 'available',
        source: 'portal',
        sourceUrl: 'https://example.test/order-secret',
        lines: [
          {
            name: 'Farine',
            reference: 'F-1',
            quantity: 1,
            unitPriceCents: 649,
            totalCents: 649,
            taxBasis: 'HT'
          }
        ]
      }
      writeSupplierOrders(db, 'halal-food-service', [
        order,
        ...Array.from({ length: 19 }, (_, index) => ({
          ...order,
          id: `hfs-${index}`,
          orderedOn: '2026-10-19'
        })),
        { ...order, id: 'last', reference: 'HFS-1', orderedOn: '2026-09-15' },
        {
          ...order,
          id: 'manual',
          reference: 'manual-invoice',
          source: 'invoice',
          orderedOn: '2026-10-28'
        }
      ])
      writeSupplierOrders(db, 'metro', [
        { ...order, source: 'invoice', reference: 'METRO-1', sourceInvoiceId: 'invoice-private' }
      ])
      writeSupplierOrders(db, 'demo-grossiste', [{ ...order, reference: 'demo-order' }])
      const catalogue = new SupplierCatalogueProducts((work) => work(db))
      const { scanId } = catalogue.begin('halal-food-service')
      catalogue.commitPage('halal-food-service', scanId, {
        nextCursor: null,
        products: [
          {
            id: 'flour',
            name: 'Farine complète',
            reference: 'F-1',
            amountCents: 649,
            sourceUrl: 'https://example.test/product-secret'
          }
        ]
      })
    } finally {
      db.close()
    }

    const runtime = { getRuntimeId: () => 'desktop' } as RpcContext['runtime']
    bindPegolottiMobileSuppliers(runtime, () => service, 'profile')
    const rpc = new RpcDispatcher({ runtime, methods: PEGOLOTTI_MOBILE_METHODS })
    const browser = {
      callerScope: { kind: 'mobile', pegolottiWeb: true, pegolottiWebProfileId: 'profile' },
      pairedDeviceId: 'browser'
    } as const
    const phone = { callerScope: { kind: 'mobile' }, pairedDeviceId: 'phone' } as const
    const request = (method: string, params: unknown) => ({
      id: 'request',
      authToken: '',
      method,
      params
    })
    const scoped = { supplierId: 'halal-food-service' }
    expect(await rpc.dispatch(request('pegolotti.web.orders', scoped), phone)).toMatchObject({
      ok: false,
      error: { code: 'forbidden' }
    })
    expect(
      await rpc.dispatch(request('pegolotti.web.orders', { ...scoped, offset: -1 }), browser)
    ).toMatchObject({ ok: false })
    expect(
      await rpc.dispatch(
        request('pegolotti.web.catalogue', { supplierId: 'demo-grossiste' }),
        browser
      )
    ).toMatchObject({ ok: false })

    const first = await rpc.dispatch(request('pegolotti.web.orders', scoped), browser)
    expect(first).toMatchObject({ ok: true, result: { nextOffset: 20 } })
    if (!first.ok) {
      throw new Error('Order page was not readable')
    }
    expect(first.result).toMatchObject({
      rows: expect.arrayContaining([
        expect.objectContaining({
          reference: 'HFS-23',
          lines: [{ name: 'Farine', quantity: 1, catalogueMatch: 'matched' }]
        })
      ])
    })
    expect(JSON.stringify(first)).not.toMatch(
      /example\.test|METRO-1|demo-order|manual-invoice|HFS-1"/
    )
    expect(
      await rpc.dispatch(request('pegolotti.web.orders', { ...scoped, offset: 20 }), browser)
    ).toMatchObject({
      ok: true,
      result: { rows: [{ reference: 'HFS-1' }], nextOffset: null }
    })
    const worldwide = await rpc.dispatch(request('pegolotti.web.orders', {}), browser)
    expect(worldwide).toMatchObject({
      ok: true,
      result: {
        rows: expect.arrayContaining([
          expect.objectContaining({ reference: 'METRO-1', source: 'invoice' })
        ])
      }
    })
    expect(JSON.stringify(worldwide)).not.toMatch(/demo-order|invoice-private|manual-invoice/)

    const catalogue = await rpc.dispatch(
      request('pegolotti.web.catalogue', { ...scoped, query: 'complete' }),
      browser
    )
    expect(catalogue).toMatchObject({
      ok: true,
      result: { rows: [{ id: 'flour', amountCents: 649 }], total: 1, nextOffset: null }
    })
    expect(JSON.stringify(catalogue)).not.toContain('product-secret')
  } finally {
    service.stop()
    await rm(root, { recursive: true, force: true })
  }
})
