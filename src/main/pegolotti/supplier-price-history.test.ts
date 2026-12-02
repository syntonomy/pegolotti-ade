import { expect, it, vi } from 'vitest'
import Database from '../sqlite/sync-database'
import { writeSupplierCollection } from './supplier-collection-result'
import { initializeSupplierSchema } from './supplier-schema'
import {
  readSupplierPriceHistory,
  readSupplierPriceMovements,
  readSupplierPriceSeries
} from './supplier-price-history'

it('keeps the first catalogue price and subsequent changes while refreshing unchanged prices', () => {
  const db = new Database(':memory:')
  vi.useFakeTimers()
  try {
    initializeSupplierSchema(db)
    db.exec("INSERT INTO suppliers (id) VALUES ('bullays')")
    const readings = [
      { amountCents: 1000, packaging: '6 × 500 g' },
      { amountCents: 1000, packaging: '6 × 500 g' },
      { amountCents: 1100, packaging: '6 × 500 g' },
      { amountCents: 1100, packaging: '12 × 500 g' },
      { amountCents: 1100, packaging: '6 × 500 g' },
      { amountCents: 1000, packaging: '6 × 500 g' },
      { amountCents: 1000, packaging: '6 × 500 g' }
    ]
    readings.forEach((reading, revision) => {
      vi.setSystemTime(new Date(Date.UTC(2026, 10, revision + 1, 12)))
      writeSupplierCollection(db, {
        id: 'bullays',
        runId: `releve-${revision}`,
        revision,
        data: {
          prices: [
            {
              reference: 'REF-18',
              name: 'Pois chiches',
              unit: 'colis',
              taxBasis: 'HT',
              ...reading
            }
          ],
          invoices: []
        },
        nextRunAt: '2026-11-10T12:00:00.000Z'
      })
    })
    const history = readSupplierPriceHistory(db, ['bullays'], 'bullays', 'REF-18')
    expect(
      history.map(({ revision, amountCents, observedAt }) => [revision, amountCents, observedAt])
    ).toEqual([
      [0, 1000, '2026-11-01T12:00:00.000Z'],
      [2, 1100, '2026-11-03T12:00:00.000Z'],
      [3, 1100, '2026-11-04T12:00:00.000Z'],
      [5, 1000, '2026-11-06T12:00:00.000Z']
    ])
    expect(
      db.prepare("SELECT observedAt FROM prices WHERE reference = 'REF-18'").get()
    ).toMatchObject({ observedAt: '2026-11-07T12:00:00.000Z' })
  } finally {
    db.close()
    vi.useRealTimers()
  }
})

it('removes old duplicate observations while preserving comparable movements and their original dates', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec(`INSERT INTO suppliers (id) VALUES ('bullays'), ('metro')`)
    const insert = db.prepare(`
      INSERT INTO priceObservations (supplierId, reference, revision, name, unit, amountCents,
        currency, observedAt, taxBasis, variant, packaging)
      VALUES (?, 'REF-17', ?, 'Pois chiches', 'colis', ?, ?, ?, ?, NULL, ?)
    `)
    const observation = (
      revision: number,
      month: number,
      day: number,
      amount: number,
      taxBasis = 'HT',
      packaging = '6 × 500 g',
      supplier = 'bullays',
      currency = 'EUR'
    ): void => {
      const date = new Date(Date.UTC(2026, month - 1, day, 12)).toISOString()
      insert.run(supplier, revision, amount, currency, date, taxBasis, packaging)
    }
    observation(0, 8, 20, 800)
    observation(1, 9, 1, 900)
    observation(2, 11, 1, 1000)
    observation(3, 11, 13, 950, 'TTC')
    observation(4, 11, 14, 1200)
    observation(5, 11, 16, 1000)
    observation(6, 11, 17, 1000)
    observation(7, 11, 18, 1800, 'HT', '12 × 500 g')
    observation(8, 11, 19, 1600, 'HT', '12 × 500 g')
    observation(9, 11, 19, 1700, 'HT', '12 × 500 g')
    observation(10, 11, 20, 5200, 'HT', '12 × 500 g', 'bullays', 'USD')
    observation(11, 11, 21, 2300, 'HT', '12 × 500 g')
    observation(12, 11, 22, 1000)
    observation(0, 11, 18, 3000, 'HT', '6 × 500 g', 'metro')
    observation(1, 11, 19, 3200, 'HT', '6 × 500 g', 'metro')

    const now = new Date(2026, 10, 20, 18)
    const movements = (days: 7 | 30 | 90) =>
      readSupplierPriceMovements(db, ['bullays'], days, 'portal', now).map((price) => [
        'revision' in price ? price.revision : null,
        price.previousAmountCents,
        price.amountCents
      ])
    const thisWeek = [
      [9, 1600, 1700],
      [8, 1800, 1600],
      [5, 1200, 1000],
      [4, 1000, 1200]
    ]
    expect(movements(7)).toEqual(thisWeek)
    expect(movements(30)).toEqual([...thisWeek, [2, 900, 1000]])
    expect(movements(90)).toEqual([...thisWeek, [2, 900, 1000], [1, 800, 900]])

    db.exec(
      'ALTER TABLE supplierSchedulerMigrations DROP COLUMN dailyCadence; PRAGMA user_version = 4'
    )
    initializeSupplierSchema(db)

    expect(
      db
        .prepare('SELECT revision FROM priceObservations ORDER BY supplierId, revision')
        .all()
        .map(({ revision }) => revision)
    ).toEqual([0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 0, 1])
    expect(movements(90)).toEqual([...thisWeek, [2, 900, 1000], [1, 800, 900]])
    const series = readSupplierPriceSeries(
      db,
      ['bullays'],
      { supplierId: 'bullays', source: 'portal', reference: 'REF-17', revision: 5 },
      now
    )
    expect(series.map(({ amountMicros, selected }) => [amountMicros, selected])).toEqual([
      [8_000_000, false],
      [9_000_000, false],
      [10_000_000, false],
      [12_000_000, false],
      [10_000_000, true]
    ])
    expect(series.at(-1)?.observedAt).toBe('2026-11-16T12:00:00.000Z')
  } finally {
    db.close()
  }
})
