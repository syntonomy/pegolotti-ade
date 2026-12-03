import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import Database from '../sqlite/sync-database'
import {
  finishSupplierInvoiceDownload,
  initializeSupplierInvoiceCadenceSchema,
  readSupplierInvoiceCadence,
  reserveSupplierInvoiceDownload,
  setSupplierInvoiceCadence
} from './supplier-invoice-download-cadence'
import { SupplierInvoiceDownloadCadenceStore } from './supplier-invoice-download-cadence-store'
import { SupplierInvoiceDownloads } from './supplier-invoice-downloads'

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

it('paces a METRO backfill with the ordinary lease and preserves saved settings', async () => {
  const db = openDatabase(':memory:')
  const clock = vi.spyOn(Date, 'now').mockReturnValue(noon)
  try {
    const downloads = new SupplierInvoiceDownloads(
      new SupplierInvoiceDownloadCadenceStore((operation) => operation(db))
    )
    const ordinary = {
      intervalSeconds: 120,
      minimumIntervalSeconds: 60,
      maxPerHour: 4,
      maximumPerHour: 4
    }
    setSupplierInvoiceCadence(db, 'metro', ordinary, { intervalSeconds: 240, maxPerHour: 2 })
    const response = new Response('%PDF-1.7')
    const { promise, resolve } = Promise.withResolvers<Response>()
    const first = downloads.downloadMetroBackfill(() => promise)
    const concurrent = reserveSupplierInvoiceDownload(db, 'metro', ordinary)
    resolve(response)
    expect(await first).toBe(response)
    expect(concurrent).toEqual({ granted: false, retryAt: '2040-01-15T12:04:00.000Z' })
    expect(await downloads.readMetroBackfill()).toMatchObject({
      intervalSeconds: 18,
      maxPerHour: 200,
      nextDownloadAt: '2040-01-15T12:00:18.000Z',
      portalPauseUntil: null
    })
    expect(readSupplierInvoiceCadence(db, 'metro', ordinary)).toMatchObject({
      intervalSeconds: 240,
      maxPerHour: 2,
      nextDownloadAt: '2040-01-15T12:04:00.000Z'
    })
    expect(await downloads.readMetroBackfill(12)).toMatchObject({
      intervalSeconds: 12,
      maxPerHour: 300,
      nextDownloadAt: '2040-01-15T12:00:12.000Z'
    })
    expect(await downloads.readMetroBackfill(8)).toMatchObject({
      intervalSeconds: 8,
      maxPerHour: 450,
      nextDownloadAt: '2040-01-15T12:00:08.000Z'
    })
    clock.mockReturnValue(noon + 3_000)
    expect(
      await downloads.downloadMetroBackfill(
        async () => {
          throw new Error('The accelerated tier sent a request before the existing deadline')
        },
        undefined,
        undefined,
        8
      )
    ).toBeNull()
    clock.mockReturnValue(noon + 8_000)
    const limited = new Response(null, { status: 429, headers: { 'Retry-After': '300' } })
    expect(
      await downloads.downloadMetroBackfill(async () => limited, undefined, undefined, 8)
    ).toBe(limited)
    expect(await downloads.readMetroBackfill(6)).toMatchObject({
      intervalSeconds: 6,
      maxPerHour: 600,
      nextDownloadAt: '2040-01-15T12:05:08.000Z',
      portalPauseUntil: '2040-01-15T12:05:08.000Z'
    })
    expect(readSupplierInvoiceCadence(db, 'metro', ordinary)).toMatchObject({
      intervalSeconds: 240,
      maxPerHour: 2
    })
  } finally {
    clock.mockRestore()
    db.close()
  }
})

it('pauses a METRO backfill when the portal omits Retry-After', async () => {
  const db = openDatabase(':memory:')
  const clock = vi.spyOn(Date, 'now').mockReturnValue(noon)
  try {
    const downloads = new SupplierInvoiceDownloads(
      new SupplierInvoiceDownloadCadenceStore((operation) => operation(db))
    )
    await downloads.downloadMetroBackfill(async () => new Response(null, { status: 503 }))
    expect((await downloads.readMetroBackfill()).portalPauseUntil).toBe('2040-01-15T12:05:00.000Z')
    clock.mockReturnValue(noon + 300_000)
    await downloads.downloadMetroBackfill(async () => new Response(null, { status: 403 }))
    expect((await downloads.readMetroBackfill()).portalPauseUntil).toBe('2040-01-15T13:05:00.000Z')
  } finally {
    clock.mockRestore()
    db.close()
  }
})
