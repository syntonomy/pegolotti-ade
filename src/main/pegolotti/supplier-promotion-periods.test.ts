import { afterEach, expect, it, vi } from 'vitest'
import Database from '../sqlite/sync-database'
import type { SupplierCatalogueProduct } from './supplier-adapter'
import {
  initializeSupplierPromotionSchema,
  SupplierPromotionStorage
} from './supplier-promotion-storage'

let db: Database | undefined

function openStore(): SupplierPromotionStorage {
  const active = new Database(':memory:')
  active.exec(
    "CREATE TABLE suppliers (id TEXT PRIMARY KEY); INSERT INTO suppliers VALUES ('metro'), ('bullays');"
  )
  db = active
  initializeSupplierPromotionSchema(active)
  return new SupplierPromotionStorage((work) => work(active))
}

const flour: SupplierCatalogueProduct = {
  id: 'flour-2kg',
  name: 'Farine 2 kg',
  amountCents: 250,
  promotion: 'active',
  promotionEvidence: { kind: 'supplier-listing', label: 'Offre du catalogue' }
}

function nov(day: number): string {
  return `2026-11-${day.toString().padStart(2, '0')}T06:35:00.000Z`
}

afterEach(() => {
  vi.useRealTimers()
  db?.close()
  db = undefined
})

it('invalidates the current promotion check without losing its schedule, receipt or observed history', () => {
  const storage = openStore()
  storage.markScheduleProvisioned('bullays')
  storage.record('bullays', 'qualified-reader', { coverage: 'listed', products: [flour] })
  storage.invalidate('bullays')
  expect(storage.latest('bullays')).toBeNull()
  expect(storage.hasProvisionedSchedule('bullays')).toBe(true)
  expect(storage.receipt('bullays', 'qualified-reader')).toMatchObject({
    status: 'done',
    provenance: 'recorded',
    coverage: 'listed',
    count: 1
  })
  expect(
    storage.list('bullays', '', 0, 10, { promotionHistory: true }).products.map(({ id }) => id)
  ).toEqual(['flour-2kg'])
})

it('retains a verified promotion selection beyond one thousand offers', () => {
  const storage = openStore()
  storage.record('bullays', 'large-selection', {
    coverage: 'listed',
    products: Array.from({ length: 1001 }, (_, index) => ({
      ...flour,
      id: `reference-${index + 1}`,
      name: `Farine ${index + 1}`
    }))
  })
  expect(storage.latest('bullays')).toMatchObject({
    status: 'done',
    coverage: 'listed',
    count: 1001
  })
  expect(storage.list('bullays', '', 0, 1).total).toBe(1001)
  expect(storage.list('bullays', 'Farine 1001', 0, 1).products).toMatchObject([
    { id: 'reference-1001', amountCents: 250 }
  ])
})

it('preserves promotion periods through partial or failed scans and closes only in the observed Halle', () => {
  const storage = openStore()
  vi.useFakeTimers()
  vi.setSystemTime(new Date(nov(1)))
  storage.record('metro', 'initial', { coverage: 'listed', store: '00010', products: [flour] })
  vi.setSystemTime(new Date(nov(2)))
  storage.record('metro', 'continued', { coverage: 'listed', store: '00010', products: [flour] })
  vi.setSystemTime(new Date(nov(3)))
  storage.record('metro', 'incomplete', { coverage: 'partial', store: '00010', products: [] })
  vi.setSystemTime(new Date(nov(4)))
  storage.record('metro', 'auth', 'needs_login')
  vi.setSystemTime(new Date(nov(5)))
  storage.record('metro', 'other-halle', { coverage: 'listed', store: '00012', products: [] })

  const history = () => storage.list('metro', 'farine', 0, 20, { promotionHistory: true })
  expect(history()).toMatchObject({
    total: 1,
    products: [
      {
        promotionPeriods: [
          { firstSeenAt: nov(1), lastSeenAt: nov(2), endedAt: null, store: '00010' }
        ]
      }
    ]
  })

  vi.setSystemTime(new Date(nov(6)))
  storage.record('metro', 'complete-absence', { coverage: 'listed', store: '00010', products: [] })
  vi.setSystemTime(new Date(nov(7)))
  storage.record('metro', 'comes-back', { coverage: 'listed', store: '00010', products: [flour] })
  expect(history().products[0]?.promotionPeriods).toEqual([
    { firstSeenAt: nov(7), lastSeenAt: nov(7), endedAt: null, store: '00010' },
    { firstSeenAt: nov(1), lastSeenAt: nov(2), endedAt: nov(6), store: '00010' }
  ])
  expect(storage.list('metro', 'farine', 0, 20, { promotionOnly: true }).total).toBe(1)
})

it('migrates the last known offer and closes it on direct regular-price evidence', () => {
  const storage = openStore()
  db!
    .prepare('INSERT INTO supplierPromotionProducts VALUES (?, ?, ?, ?, ?)')
    .run(
      'bullays',
      flour.id,
      'farine',
      'farine',
      JSON.stringify({ ...flour, supplierId: 'bullays', observedAt: nov(1) })
    )
  initializeSupplierPromotionSchema(db!)
  vi.useFakeTimers()
  vi.setSystemTime(new Date(nov(3)))
  storage.record('bullays', 'regular-price', {
    coverage: 'partial',
    observedRegularIds: [flour.id],
    products: []
  })
  expect(
    storage.list('bullays', 'farine', 0, 10, { promotionHistory: true }).products[0]
      ?.promotionPeriods
  ).toEqual([{ firstSeenAt: nov(1), lastSeenAt: nov(1), endedAt: nov(3) }])
})

it('keeps the known legacy run after new checks without copying the previous success into its result', () => {
  const storage = openStore()
  db!
    .prepare(`
      INSERT INTO supplierPromotionChecks
        (supplierId, runId, status, checkedAt, lastSuccessAt, coverage, count)
      VALUES ('metro', 'legacy-failed', 'failed', ?, ?, 'listed', 7)
    `)
    .run(nov(2), nov(1))
  initializeSupplierPromotionSchema(db!)
  vi.useFakeTimers()
  vi.setSystemTime(new Date(nov(3)))
  storage.record('metro', 'partial-empty', { coverage: 'partial', products: [] })
  initializeSupplierPromotionSchema(db!)

  expect(storage.receipt('metro', 'legacy-failed')).toEqual({
    supplierId: 'metro',
    runId: 'legacy-failed',
    provenance: 'legacy',
    status: 'failed',
    checkedAt: nov(2),
    lastSuccessAt: nov(1),
    count: null,
    coverage: null,
    store: null,
    failure: null
  })
  expect(storage.receipt('metro', 'overwritten')).toBeNull()
  expect(storage.receipt('bullays', 'legacy-failed')).toBeNull()
  expect(storage.receipt('metro', 'partial-empty')).toMatchObject({
    provenance: 'recorded',
    status: 'done',
    coverage: 'partial',
    count: 0
  })
})

it('rolls back the receipt and the end of an offer when the latest result fails to commit', () => {
  const storage = openStore()
  vi.useFakeTimers()
  vi.setSystemTime(new Date(nov(1)))
  storage.record('metro', 'initial', { coverage: 'listed', store: '00010', products: [flour] })
  db!.exec(`
    CREATE TEMP TRIGGER fail_selected_promotion BEFORE UPDATE ON supplierPromotionChecks
    WHEN NEW.runId = 'rolled-back'
    BEGIN SELECT RAISE(ABORT, 'fixture commit failure'); END;
  `)
  vi.setSystemTime(new Date(nov(2)))
  expect(() =>
    storage.record('metro', 'rolled-back', { coverage: 'listed', store: '00010', products: [] })
  ).toThrow('fixture commit failure')

  expect(storage.receipt('metro', 'rolled-back')).toBeNull()
  expect(storage.latest('metro')).toMatchObject({ checkedAt: nov(1), count: 1 })
  expect(
    storage.list('metro', 'farine', 0, 10, { promotionHistory: true }).products[0]?.promotionPeriods
  ).toEqual([{ firstSeenAt: nov(1), lastSeenAt: nov(1), endedAt: null, store: '00010' }])
})
