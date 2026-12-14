import { afterEach, expect, it, vi } from 'vitest'
import Database from '../sqlite/sync-database'
import {
  deferredSupplierInvoicesDueAt,
  finishSupplierInvoiceDownload,
  initializeSupplierInvoiceCadenceSchema,
  reserveSupplierInvoiceDownload
} from './supplier-invoice-download-cadence'
import { SupplierMonitor } from './supplier-monitor'

const policy = { intervalSeconds: 10, maxPerHour: 4, minimumIntervalSeconds: 5, maximumPerHour: 6 }

afterEach(() => {
  vi.useRealTimers()
})

it('starts the invoices-only collection a deferred download was waiting for once its slot opens', async () => {
  vi.useFakeTimers({ now: Date.parse('2040-01-15T12:00:00.000Z') })
  const db = new Database(':memory:')
  const collect = vi.fn(async () => {
    db.prepare('INSERT INTO supplierRuns VALUES (?, ?)').run('bullays', new Date().toISOString())
  })
  const monitor = new SupplierMonitor(
    async () => {},
    async () => {
      // The database worker reads its own clock after the request reaches it.
      vi.setSystemTime(Date.now() + 5)
      const nextRunAt = deferredSupplierInvoicesDueAt(db, 'bullays', policy)
      return nextRunAt ? [{ id: 'bullays', nextRunAt, kind: 'invoices' }] : []
    },
    collect
  )
  try {
    db.exec(`
      CREATE TABLE suppliers (id TEXT PRIMARY KEY, status TEXT);
      CREATE TABLE supplierRuns (supplierId TEXT, startedAt TEXT);
      INSERT INTO suppliers VALUES ('bullays', 'partial');
      INSERT INTO supplierRuns VALUES ('bullays', '2040-01-15T11:59:59.000Z');
    `)
    initializeSupplierInvoiceCadenceSchema(db)
    const first = reserveSupplierInvoiceDownload(db, 'bullays', policy)
    if (!first.granted) {
      throw new Error('The first download should be granted')
    }
    finishSupplierInvoiceDownload(db, 'bullays', policy, first.token)
    vi.setSystemTime(Date.parse('2040-01-15T12:00:01.000Z'))
    expect(reserveSupplierInvoiceDownload(db, 'bullays', policy)).toEqual({
      granted: false,
      retryAt: '2040-01-15T12:00:10.000Z'
    })

    await monitor.start()
    await vi.advanceTimersByTimeAsync(8_000)
    expect(collect).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(collect).toHaveBeenCalledWith('bullays', 'invoices')
    expect(deferredSupplierInvoicesDueAt(db, 'bullays', policy)).toBeNull()
  } finally {
    monitor.stop()
    db.close()
  }
})
