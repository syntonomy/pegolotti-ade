import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type * as workerThreadChildProcess from '../worker-thread-child-process/worker-thread-child-process'
import { SupplierStorage } from './database-worker/supplier-storage-client'
import type { SupplierOrder } from './supplier-adapter'

vi.mock('../worker-thread-child-process/worker-thread-child-process', async (original) => ({
  ...(await original<typeof workerThreadChildProcess>()),
  canSpawnOnWorkerThread: () => false
}))

const order = (id: string, orderedOn: string): SupplierOrder => ({
  id,
  reference: id,
  source: 'portal',
  status: 'Validée',
  orderedOn,
  totalCents: null,
  currency: 'EUR',
  detailsStatus: 'unavailable',
  lines: []
})

it('keeps the period and the completeness of the last order history read', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'pegolotti-order-coverage-'))
  const supplierId = 'connector-1111111111111111'
  const storage = new SupplierStorage(root, [
    { id: supplierId, name: 'Fournisseur', description: '', orderHistory: true }
  ])
  try {
    await storage.ready
    await storage.completeRun(
      supplierId,
      'run',
      1,
      {
        prices: [],
        invoices: [],
        orders: [order('CM000041', '2025-10-21'), order('CM000050', '2026-01-14')],
        orderCoverage: { pages: 2, complete: false },
        notice: 'Historique partiel.'
      },
      '2026-12-10T10:00:00.000Z'
    )
    const { suppliers } = await storage.supplierRecords('connections')
    expect(suppliers[0]).toMatchObject({
      status: 'partial',
      orderCoverage: {
        orders: 2,
        firstOrderedOn: '2025-10-21',
        lastOrderedOn: '2026-01-14',
        read: { pages: 2, complete: false }
      }
    })
  } finally {
    storage.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
