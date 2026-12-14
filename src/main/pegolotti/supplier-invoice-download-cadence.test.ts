import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import {
  beginSupplierPortalPass,
  deferredSupplierPassesDue,
  endSupplierPortalPass,
  initializeSupplierInvoiceCadenceSchema
} from './supplier-invoice-download-cadence'

const noon = Date.parse('2040-01-15T12:00:00.000Z')

it('resumes only interrupted or paused passes, until a later run starts', () => {
  const db = new Database(':memory:')
  try {
    db.exec(`
      CREATE TABLE suppliers (id TEXT PRIMARY KEY, status TEXT);
      CREATE TABLE supplierRuns (supplierId TEXT, startedAt TEXT);
      INSERT INTO suppliers VALUES ('supplier-a', 'running');
      INSERT INTO supplierRuns VALUES ('supplier-a', '2040-01-15T11:59:59.000Z');
    `)
    initializeSupplierInvoiceCadenceSchema(db)
    beginSupplierPortalPass(db, 'supplier-a', 'collection', noon)
    expect(new Map(deferredSupplierPassesDue(db)).get('supplier-a') ?? null).toBeNull()
    // The app closed mid-pass: startup recovery marks the supplier failed.
    db.exec("UPDATE suppliers SET status = 'failed'")
    expect(new Map(deferredSupplierPassesDue(db)).get('supplier-a') ?? null).toEqual({
      dueAt: '2040-01-15T12:00:00.000Z',
      operation: 'collection'
    })
    // Resumed and cut short again: the next resume backs off instead of looping.
    beginSupplierPortalPass(db, 'supplier-a', 'collection', noon + 30_000)
    expect(new Map(deferredSupplierPassesDue(db)).get('supplier-a') ?? null).toEqual({
      dueAt: '2040-01-15T12:15:30.000Z',
      operation: 'collection'
    })

    db.exec("UPDATE suppliers SET status = 'running'")
    beginSupplierPortalPass(db, 'supplier-a', 'invoice-list', noon + 60_000)
    endSupplierPortalPass(db, 'supplier-a', null)
    db.exec("UPDATE suppliers SET status = 'done'")
    expect(new Map(deferredSupplierPassesDue(db)).get('supplier-a') ?? null).toBeNull()

    beginSupplierPortalPass(db, 'supplier-a', 'invoice-list', noon + 120_000)
    endSupplierPortalPass(db, 'supplier-a', '2040-01-15T13:00:00.000Z')
    db.exec("UPDATE suppliers SET status = 'partial'")
    expect(new Map(deferredSupplierPassesDue(db)).get('supplier-a') ?? null).toEqual({
      dueAt: '2040-01-15T13:00:00.000Z',
      operation: 'invoice-list'
    })
    // An orders pass refused during the portal's wait is resumed with the paused read, at its date.
    expect(beginSupplierPortalPass(db, 'supplier-a', 'orders', noon + 180_000)).toBe(
      '2040-01-15T13:00:00.000Z'
    )
    expect(new Map(deferredSupplierPassesDue(db)).get('supplier-a') ?? null).toEqual({
      dueAt: '2040-01-15T13:00:00.000Z',
      operation: 'collection'
    })
    db.exec("INSERT INTO supplierRuns VALUES ('supplier-a', '2040-01-15T12:30:00.000Z')")
    expect(new Map(deferredSupplierPassesDue(db)).get('supplier-a') ?? null).toBeNull()
  } finally {
    db.close()
  }
})
