import { afterEach, expect, it, vi } from 'vitest'
import Database from '../sqlite/sync-database'
import {
  beginSupplierPortalPass,
  deferredSupplierPassesDue,
  endSupplierPortalPass,
  initializeSupplierInvoiceCadenceSchema
} from './supplier-invoice-download-cadence'
import { SupplierMonitor } from './supplier-monitor'

afterEach(() => {
  vi.useRealTimers()
})

it('resumes the orders pass the portal paused once its wait ends, with monitoring off', async () => {
  vi.useFakeTimers({ now: Date.parse('2040-01-15T12:00:00.000Z') })
  const db = new Database(':memory:')
  const collect = vi.fn(async () => {
    db.prepare('INSERT INTO supplierRuns VALUES (?, ?)').run('supplier-a', new Date().toISOString())
  })
  const monitor = new SupplierMonitor(
    async () => {},
    async () => {
      // The database worker reads its own clock after the request reaches it.
      vi.setSystemTime(Date.now() + 5)
      const due = new Map(deferredSupplierPassesDue(db)).get('supplier-a') ?? null
      return due
        ? [{ id: 'supplier-a', nextRunAt: due.dueAt, kind: 'resume', operation: due.operation }]
        : []
    },
    collect
  )
  try {
    db.exec(`
      CREATE TABLE suppliers (id TEXT PRIMARY KEY, status TEXT);
      CREATE TABLE supplierRuns (supplierId TEXT, startedAt TEXT);
      INSERT INTO suppliers VALUES ('supplier-a', 'partial');
      INSERT INTO supplierRuns VALUES ('supplier-a', '2040-01-15T11:59:59.000Z');
    `)
    initializeSupplierInvoiceCadenceSchema(db)
    beginSupplierPortalPass(db, 'supplier-a', 'orders')
    endSupplierPortalPass(db, 'supplier-a', '2040-01-15T12:20:00.000Z')

    await monitor.start()
    await vi.advanceTimersByTimeAsync(19 * 60_000)
    expect(collect).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    expect(collect).toHaveBeenCalledWith('supplier-a', 'resume', 'orders')
    expect(new Map(deferredSupplierPassesDue(db)).get('supplier-a') ?? null).toBeNull()
  } finally {
    monitor.stop()
    db.close()
  }
})
