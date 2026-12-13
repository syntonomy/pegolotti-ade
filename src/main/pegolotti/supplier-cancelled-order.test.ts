import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type * as workerThreadChildProcess from '../worker-thread-child-process/worker-thread-child-process'
import { SupplierStorage } from './database-worker/supplier-storage-client'
import { SupplierBusinessRecords } from './supplier-business-records'
import { SupplierLoginRequired, type SupplierOrder } from './supplier-adapter'

vi.mock('../worker-thread-child-process/worker-thread-child-process', async (original) => ({
  ...(await original<typeof workerThreadChildProcess>()),
  canSpawnOnWorkerThread: () => false
}))

function order(id: string, source: 'portal' | 'invoice', status: string): SupplierOrder {
  return {
    id,
    reference: id,
    source,
    status,
    orderedOn: '2026-12-09',
    totalCents: 500,
    currency: 'EUR',
    detailsStatus: 'available',
    lines: [
      {
        name: 'Pain',
        reference: 'P1',
        quantity: 1,
        unitPriceCents: 500,
        totalCents: 500,
        taxBasis: 'HT'
      }
    ]
  }
}

it('forgets only the confirmed pending portal order for the bound supplier account', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'pegolotti-cancelled-order-'))
  const supplierId = 'connector-1111111111111111'
  const otherSupplierId = 'connector-2222222222222222'
  const storage = new SupplierStorage(root, [
    { id: supplierId, name: 'Fournisseur', description: '', orderHistory: true },
    { id: otherSupplierId, name: 'Autre fournisseur', description: '', orderHistory: true }
  ])
  try {
    await storage.ready
    await storage.bindAccount(supplierId, 'account-a')
    await storage.bindAccount(otherSupplierId, 'account-b')
    await storage.completeRun(
      supplierId,
      'first-run',
      1,
      {
        prices: [],
        invoices: [],
        orders: [
          order('CM000041', 'portal', 'En attente'),
          order('CM000042', 'portal', 'En attente'),
          order('CM000043', 'portal', 'Validée'),
          order('invoice-order', 'invoice', 'En attente')
        ]
      },
      '2026-12-10T10:00:00.000Z'
    )
    await storage.completeRun(
      otherSupplierId,
      'other-run',
      1,
      { prices: [], invoices: [], orders: [order('CM000041', 'portal', 'En attente')] },
      '2026-12-10T10:00:00.000Z'
    )
    const records = new SupplierBusinessRecords(storage)
    await expect(
      records.forgetCancelledPortalOrder(supplierId, 'other-account', 'CM000041')
    ).rejects.toBeInstanceOf(SupplierLoginRequired)
    expect(
      (await storage.snapshot()).orders?.some(
        ({ supplierId: source, id }) => source === supplierId && id === 'CM000041'
      )
    ).toBe(true)

    await records.forgetCancelledPortalOrder(supplierId, 'account-a', 'CM000041')
    await records.forgetCancelledPortalOrder(supplierId, 'account-a', 'CM000041')
    await records.forgetCancelledPortalOrder(supplierId, 'account-a', 'CM000043')
    await records.forgetCancelledPortalOrder(supplierId, 'account-a', 'invoice-order')
    await records.forgetCancelledPortalOrder(supplierId, 'account-a', 'CM999999')
    expect(
      (await storage.snapshot()).orders
        ?.map(({ supplierId, id, source, status }) => `${supplierId}|${id}|${source}|${status}`)
        .sort()
    ).toEqual([
      'connector-1111111111111111|CM000042|portal|En attente',
      'connector-1111111111111111|CM000043|portal|Validée',
      'connector-1111111111111111|invoice-order|invoice|En attente',
      'connector-2222222222222222|CM000041|portal|En attente'
    ])
  } finally {
    storage.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
