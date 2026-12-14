import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import {
  deferredSupplierInvoicesDueAt,
  finishSupplierInvoiceDownload,
  initializeSupplierInvoiceCadenceSchema,
  readSupplierInvoiceCadence,
  reserveSupplierInvoiceDownload,
  setSupplierInvoiceCadence
} from './supplier-invoice-download-cadence'

const policy = {
  intervalSeconds: 10,
  maxPerHour: 4,
  minimumIntervalSeconds: 5,
  maximumPerHour: 6
}
const supplier = 'bullays'
const noon = Date.parse('2040-01-15T12:00:00.000Z')

function openDatabase(path: string): Database {
  const db = new Database(path)
  db.exec(`
    CREATE TABLE IF NOT EXISTS suppliers (id TEXT PRIMARY KEY);
    INSERT OR IGNORE INTO suppliers (id) VALUES ('bullays'), ('halal-food-service'), ('metro');
  `)
  initializeSupplierInvoiceCadenceSchema(db)
  return db
}

function reserve(db: Database, at: number): string {
  const result = reserveSupplierInvoiceDownload(db, supplier, policy, at)
  if (!result.granted) {
    throw new Error(`Unexpected refusal until ${result.retryAt}`)
  }
  return result.token
}

it('keeps the lease, spacing, and rolling window across a reopen and a stricter quota', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-invoice-cadence-'))
  const path = join(root, 'suppliers.sqlite3')
  let db = openDatabase(path)
  try {
    setSupplierInvoiceCadence(db, supplier, policy, { intervalSeconds: 15, maxPerHour: 3 }, noon)
    const expired = reserve(db, noon)
    db.close()
    db = openDatabase(path)

    expect(reserveSupplierInvoiceDownload(db, supplier, policy, noon + 20_000)).toEqual({
      granted: false,
      retryAt: '2040-01-15T12:01:00.000Z'
    })
    const active = reserve(db, noon + 60_000)
    finishSupplierInvoiceDownload(db, supplier, policy, expired, {}, noon + 61_000)
    expect(reserveSupplierInvoiceDownload(db, supplier, policy, noon + 61_000)).toEqual({
      granted: false,
      retryAt: '2040-01-15T12:02:00.000Z'
    })
    finishSupplierInvoiceDownload(db, supplier, policy, active, {}, noon + 65_000)
    expect(reserveSupplierInvoiceDownload(db, supplier, policy, noon + 71_000)).toEqual({
      granted: false,
      retryAt: '2040-01-15T12:01:15.000Z'
    })
    const third = reserve(db, noon + 75_000)
    finishSupplierInvoiceDownload(db, supplier, policy, third, {}, noon + 78_000)
    expect(readSupplierInvoiceCadence(db, supplier, policy, noon + 80_000)).toMatchObject({
      intervalSeconds: 15,
      maxPerHour: 3,
      nextDownloadAt: '2040-01-15T13:00:00.000Z'
    })
    expect(
      setSupplierInvoiceCadence(
        db,
        supplier,
        policy,
        { intervalSeconds: 15, maxPerHour: 2 },
        noon + 80_000
      ).nextDownloadAt
    ).toBe('2040-01-15T13:01:00.000Z')
    expect(reserveSupplierInvoiceDownload(db, supplier, policy, noon + 3_660_000)).toMatchObject({
      granted: true
    })
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
})

it('keeps Retry-After independent of settings and other suppliers and backs off a bare 429', () => {
  const db = openDatabase(':memory:')
  try {
    const previous = reserve(db, noon)
    const first = reserve(db, noon + 60_000)
    finishSupplierInvoiceDownload(
      db,
      supplier,
      policy,
      previous,
      { status: 503, retryAfter: 'Sun, 15 Jan 2040 14:00:00 GMT' },
      noon + 61_000
    )
    finishSupplierInvoiceDownload(db, supplier, policy, first, { retryAfter: '1' }, noon + 62_000)
    finishSupplierInvoiceDownload(
      db,
      supplier,
      policy,
      previous,
      { retryAfter: '14400' },
      noon + 63_000
    )
    expect(
      setSupplierInvoiceCadence(
        db,
        supplier,
        policy,
        { intervalSeconds: 5, maxPerHour: 6 },
        noon + 70_000
      ).nextDownloadAt
    ).toBe('2040-01-15T14:00:00.000Z')
    expect(
      reserveSupplierInvoiceDownload(db, 'halal-food-service', policy, noon + 70_000)
    ).toMatchObject({ granted: true })

    const second = reserve(db, noon + 7_200_000)
    finishSupplierInvoiceDownload(
      db,
      supplier,
      policy,
      second,
      { status: 429, retryAfter: 'absent' },
      noon + 7_203_000
    )
    expect(reserveSupplierInvoiceDownload(db, supplier, policy, noon + 7_300_000)).toEqual({
      granted: false,
      retryAt: '2040-01-15T15:00:03.000Z'
    })
  } finally {
    db.close()
  }
})

it('resumes deferred invoices of a partial supplier until a later run starts', () => {
  const db = new Database(':memory:')
  try {
    db.exec(`
      CREATE TABLE suppliers (id TEXT PRIMARY KEY, status TEXT);
      CREATE TABLE supplierRuns (supplierId TEXT, startedAt TEXT);
      INSERT INTO suppliers (id, status) VALUES ('bullays', 'partial');
      INSERT INTO supplierRuns VALUES ('bullays', '2040-01-15T11:59:59.000Z');
    `)
    initializeSupplierInvoiceCadenceSchema(db)
    finishSupplierInvoiceDownload(db, supplier, policy, reserve(db, noon), {}, noon + 500)
    expect(reserveSupplierInvoiceDownload(db, supplier, policy, noon + 8_000)).toMatchObject({
      granted: false
    })
    expect(deferredSupplierInvoicesDueAt(db, supplier, policy, noon + 8_500)).toBeNull()
    expect(reserveSupplierInvoiceDownload(db, supplier, policy, noon + 1_000)).toMatchObject({
      granted: false
    })
    expect(deferredSupplierInvoicesDueAt(db, supplier, policy, noon + 2_000)).toBe(
      '2040-01-15T12:00:10.000Z'
    )
    expect(deferredSupplierInvoicesDueAt(db, supplier, policy, noon + 20_000)).toBe(
      '2040-01-15T12:00:20.000Z'
    )
    db.exec("UPDATE suppliers SET status = 'failed'")
    expect(deferredSupplierInvoicesDueAt(db, supplier, policy, noon + 20_000)).toBeNull()
    db.exec(`
      UPDATE suppliers SET status = 'partial';
      INSERT INTO supplierRuns VALUES ('bullays', '2040-01-15T12:00:30.000Z');
    `)
    expect(deferredSupplierInvoicesDueAt(db, supplier, policy, noon + 40_000)).toBeNull()
  } finally {
    db.close()
  }
})
