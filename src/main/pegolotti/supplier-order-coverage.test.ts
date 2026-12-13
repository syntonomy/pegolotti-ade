import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import Database from '../sqlite/sync-database'
import type * as workerThreadChildProcess from '../worker-thread-child-process/worker-thread-child-process'
import { SupplierStorage } from './database-worker/supplier-storage-client'
import {
  initializeSupplierOrderCoverage,
  readSupplierOrderCoverage,
  writeSupplierOrderCoverage
} from './supplier-order-coverage'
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

it('adds the publication scope to an older coverage table and keeps it across reads', () => {
  const db = new Database(':memory:')
  try {
    db.exec(`
      CREATE TABLE suppliers (id TEXT PRIMARY KEY);
      CREATE TABLE supplierOrders (supplierId TEXT, orderedOn TEXT);
      INSERT INTO suppliers (id) VALUES ('easycmd'), ('prestashop');
      CREATE TABLE supplierOrderCoverage (
        supplierId TEXT PRIMARY KEY REFERENCES suppliers(id),
        pages INTEGER NOT NULL CHECK (pages >= 0),
        complete INTEGER NOT NULL CHECK (complete IN (0, 1)),
        observedAt TEXT NOT NULL
      );
    `)
    initializeSupplierOrderCoverage(db)
    writeSupplierOrderCoverage(
      db,
      'easycmd',
      { pages: 2, complete: false, scope: 'portal-latest' },
      '2026-12-13T10:00:00.000Z'
    )
    writeSupplierOrderCoverage(
      db,
      'prestashop',
      { pages: 3, complete: true },
      '2026-12-13T11:00:00.000Z'
    )
    const coverage = readSupplierOrderCoverage(db)
    expect(coverage.get('easycmd')?.read).toEqual({
      pages: 2,
      complete: false,
      observedAt: '2026-12-13T10:00:00.000Z',
      scope: 'portal-latest'
    })
    expect(coverage.get('prestashop')?.read).toEqual({
      pages: 3,
      complete: true,
      observedAt: '2026-12-13T11:00:00.000Z'
    })
  } finally {
    db.close()
  }
})
