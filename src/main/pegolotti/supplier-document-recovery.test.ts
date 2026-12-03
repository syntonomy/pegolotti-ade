import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import {
  pegolottiDeclarativeSupplierManifestSchema,
  pegolottiOdooSupplierManifestSchema
} from '../../shared/pegolotti-connector-manifest'
import { createOdooSupplierAdapter } from './odoo-supplier-adapter'
import { connectorOdooRecipeFixture } from './connector-odoo-recipe-fixture'
import { connectorRecipeFixture } from './connector-recipe-fixture'
import { createDeclarativeSupplierAdapter } from './declarative-supplier-adapter'
import { PegolottiService } from './index'
import type { SupplierAdapter, SupplierCollection } from './supplier-adapter'
import { SupplierStorage } from './supplier-storage'

it('replays only the activated supplier documents once for the attached account using the normal PDF cadence', async () => {
  const supplierId = 'connector-0123456789abcdef'
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-metro-document-recovery-'))
  const pdf = Buffer.from('%PDF-1.7\n%%EOF')
  const verifyAccount = vi.fn(async () => 'restaurant-attached')
  const collect = vi.fn(async () => {
    throw new Error('The repair must only read documents')
  })
  const supplier: SupplierAdapter = {
    id: supplierId,
    name: 'METRO',
    description: '',
    invoiceImport: 'portal',
    verifyAccount,
    collect,
    collectDocuments: async (_, { accountKey, downloadInvoice }) => {
      expect(accountKey).toBe('restaurant-attached')
      const response = await downloadInvoice(async () => new Response(pdf), 'metro-document-1')
      return {
        invoices: response
          ? [
              {
                id: 'metro-document-1',
                number: 'METRO-1',
                issuedOn: '2026-11-18',
                totalCents: 395,
                currency: 'EUR',
                pdf: new Uint8Array(await response.arrayBuffer())
              }
            ]
          : []
      }
    }
  }
  const service = new PegolottiService(root, [supplier])
  const runId = 'repair-metro-invoice-list'
  try {
    expect(await service.resumeSupplierDocuments(supplierId, runId, 'invoice-list')).toBe('settled')
    expect(verifyAccount).not.toHaveBeenCalled()
    const storage = new SupplierStorage(root, [supplier])
    storage.bindAccount(supplierId, 'restaurant-attached')
    const ordinaryDeadline = '2099-01-01T00:00:00.000Z'
    storage.setMonitoring(supplierId, true, ordinaryDeadline)

    expect(await service.resumeSupplierDocuments(supplierId, runId, 'invoice-list')).toBe('settled')
    expect(await service.readSupplierRun(supplierId, runId)).toMatchObject({
      status: 'done',
      invoiceCount: 1,
      priceCount: 0
    })
    expect(await service.supplierInvoiceDocument(supplierId, 'metro-document-1')).toEqual(
      new Uint8Array(pdf)
    )
    expect((await service.invoiceDownloads.read(supplierId))?.nextDownloadAt).not.toBeNull()
    expect(storage.scheduled()).toEqual([{ id: supplierId, nextRunAt: ordinaryDeadline }])
    service.stop()

    const reopened = new PegolottiService(root, [supplier])
    try {
      expect(await reopened.resumeSupplierDocuments(supplierId, runId, 'invoice-list')).toBe(
        'settled'
      )
      expect(verifyAccount).toHaveBeenCalledTimes(1)
      expect(collect).not.toHaveBeenCalled()
    } finally {
      reopened.stop()
    }
  } finally {
    service.stop()
    rmSync(root, { recursive: true, force: true })
  }
})

it('waits for an ordinary METRO run before retrying one interrupted recovery', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-metro-interrupted-recovery-'))
  const ordinary = Promise.withResolvers<SupplierCollection>()
  const collectDocuments = vi.fn(async () => ({ invoices: [] }))
  const supplier: SupplierAdapter = {
    id: 'metro',
    name: 'METRO',
    description: '',
    invoiceImport: 'portal',
    verifyAccount: async () => 'restaurant-attached',
    collect: () => ordinary.promise,
    collectDocuments
  }
  const service = new PegolottiService(root, [supplier])
  const runId = 'repair-metro-interrupted'
  try {
    const storage = new SupplierStorage(root, [supplier])
    storage.bindAccount('metro', 'restaurant-attached')
    storage.beginRun('metro', runId, 'scheduled', false)
    await service.recoverInterruptedCollections()

    const ongoing = service.runSupplierCollection('metro', 'ordinary', 'scheduled')
    expect(await service.resumeSupplierDocuments('metro', runId, 'invoice-list')).toBe('retry')
    ordinary.resolve({ prices: [], invoices: [] })
    await ongoing

    expect(await service.resumeSupplierDocuments('metro', runId, 'invoice-list')).toBe('settled')
    expect(await service.readSupplierRunHistory('metro')).toEqual([
      expect.objectContaining({ status: 'done', trigger: 'scheduled' }),
      expect.objectContaining({ id: 'ordinary', status: 'done' }),
      expect.objectContaining({ id: runId, status: 'interrupted' })
    ])
    expect(await service.resumeSupplierDocuments('metro', runId, 'invoice-list')).toBe('settled')
    expect(collectDocuments).toHaveBeenCalledTimes(1)
  } finally {
    service.stop()
    rmSync(root, { recursive: true, force: true })
  }
})

it('replays the repaired document route only for a newly installed declarative connector', async () => {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Grossiste de recette',
    origin: 'https://achats.example.com',
    loginPath: '/compte',
    orderSource: 'portal',
    routes: {
      account: '/api/me',
      catalogue: '/api/catalogue',
      orders: '/api/orders',
      invoices: '/api/invoices',
      invoicePdf: '/api/invoice/pdf',
      cart: '/api/cart',
      cartMutation: '/api/cart/lines'
    }
  })
  const { transport, pdf } = connectorRecipeFixture(manifest)
  const allowed = new Set(['/api/me', '/api/orders'])
  let changedOrders = true
  const read = (method: 'read' | 'readJson') => async (path: string) => {
    if (!allowed.has(path)) {
      throw new Error(`Unexpected portal request ${path}`)
    }
    if (path === '/api/orders' && changedOrders) {
      return Response.json({ purchases: [] })
    }
    return transport[method](path)
  }
  const id = 'connector-1000000000000000'
  const supplier = createDeclarativeSupplierAdapter(id, manifest, {
    ...transport,
    read: read('read'),
    readJson: read('readJson')
  })
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-declarative-document-recovery-'))
  const report = vi.fn()
  const service = new PegolottiService(root, [supplier], undefined, report)
  try {
    const storage = new SupplierStorage(root, [supplier])
    storage.bindAccount(id, await supplier.verifyAccount!())
    await service.runSupplierCollection(id, 'before-repair', 'scheduled')
    expect(report).toHaveBeenCalledWith({
      supplierId: id,
      runId: 'before-repair',
      code: 'incompatible-response',
      operation: 'orders'
    })

    changedOrders = false
    await service.resumeSupplierDocuments(id, 'repair-orders', 'orders')
    expect(await service.readSupplierRun(id, 'repair-orders')).toMatchObject({ status: 'done' })
    expect(await service.snapshot()).toMatchObject({
      invoices: [],
      orders: [expect.objectContaining({ supplierId: id, reference: 'BC-71', source: 'portal' })]
    })

    allowed.delete('/api/orders')
    allowed.add('/api/invoices')
    allowed.add('/api/invoice/pdf?id=invoice-123')
    await service.resumeSupplierDocuments(id, 'repair-invoices', 'invoice-list')
    expect(await service.readSupplierRun(id, 'repair-invoices')).toMatchObject({
      status: 'done',
      invoiceCount: 1
    })
    const { invoices } = await service.snapshot()
    expect(invoices).toMatchObject([{ supplierId: id, number: 'F-123' }])
    expect(await service.supplierInvoiceDocument(id, invoices[0]!.id)).toEqual(Uint8Array.from(pdf))
  } finally {
    service.stop()
    rmSync(root, { recursive: true, force: true })
  }
})

it('restores PDFs from a newly installed Odoo connector with invoice-derived orders', async () => {
  const manifest = pegolottiOdooSupplierManifestSchema.parse({
    version: 2,
    protocol: 'odoo-website-sale',
    name: 'Grossiste de recette',
    origin: 'https://achats.example.com',
    invoiceIssuer: 'Grossiste de recette',
    orderSource: 'invoice',
    routes: {
      account: '/my/home',
      login: '/web/login',
      catalogue: '/shop',
      invoices: '/my/invoices',
      cart: '/shop/cart',
      cartAdd: '/shop/cart/add',
      cartUpdate: '/shop/cart/update',
      variant: '/website_sale/get_combination_info'
    }
  })
  const { transport, pdf } = connectorOdooRecipeFixture(manifest)
  const allowed = new Set([
    '/my/home',
    '/my/invoices',
    '/my/invoices/123',
    '/my/invoices/123?report_type=pdf&download=true'
  ])
  const id = 'connector-2000000000000000'
  const supplier = createOdooSupplierAdapter(manifest, id, {
    ...transport,
    async read(path) {
      if (!allowed.has(path)) {
        throw new Error(`Unexpected Odoo portal request ${path}`)
      }
      return transport.read(path)
    }
  })
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-odoo-document-recovery-'))
  const service = new PegolottiService(root, [supplier])
  try {
    new SupplierStorage(root, [supplier]).bindAccount(id, await supplier.verifyAccount!())
    await service.resumeSupplierDocuments(id, 'repair-orders', 'orders')
    expect(await service.readSupplierRunHistory(id)).toEqual([])
    await service.resumeSupplierDocuments(id, 'repair-invoices', 'invoice-list')
    expect(await service.readSupplierRun(id, 'repair-invoices')).toMatchObject({
      status: 'done',
      invoiceCount: 1
    })
    expect(await service.supplierInvoiceDocument(id, `${id}-123`)).toEqual(Uint8Array.from(pdf))
  } finally {
    service.stop()
    rmSync(root, { recursive: true, force: true })
  }
})
