import { expect, it } from 'vitest'
import type { PegolottiOrder } from '../../shared/pegolotti'
import Database from '../sqlite/sync-database'
import {
  initializeSupplierInvoiceAnalysisSchema,
  writeSupplierInvoiceAnalysis
} from './supplier-invoice-analysis-store'
import { initializeSupplierOrderSchema, writeSupplierOrders } from './supplier-orders'
import {
  readSupplierTimelineMovement,
  readSupplierTimelineMovements,
  readSupplierTimelineSeries
} from './supplier-price-timeline'
import { initializeSupplierSchema } from './supplier-schema'

it('retains the first purchase, skips repeated evidence across sources and keeps the return to an earlier price', () => {
  const db = new Database(':memory:')
  const supplierId = 'halal-food-service'
  const name = 'Pois chiches 6x500g'
  const reference = 'POIS6'
  const unit = 'colis'
  const packaging = '6 × 500 g'
  const line = (amountCents: number) => ({
    name,
    reference,
    quantity: 1,
    billingUnit: 'Colis',
    taxBasis: 'HT' as const,
    unitPriceCents: amountCents,
    totalCents: amountCents
  })
  try {
    initializeSupplierSchema(db)
    initializeSupplierOrderSchema(db)
    initializeSupplierInvoiceAnalysisSchema(db, [])
    db.exec("INSERT INTO suppliers (id) VALUES ('halal-food-service')")
    db.prepare(`
      INSERT INTO supplierCatalogueProducts (supplierId, id, scanId, label, keywords, document)
      VALUES (?, ?, 'scan', 'pois', 'pois', ?)
    `).run(
      supplierId,
      reference,
      JSON.stringify({
        id: reference,
        supplierId,
        reference,
        name,
        unit,
        packaging,
        taxBasis: 'HT',
        observedAt: '2026-11-03T12:00:00.000Z'
      })
    )
    function order(id: string, date: string, price: number, source: PegolottiOrder['source']) {
      writeSupplierOrders(db, supplierId, [
        {
          id,
          reference: id,
          source,
          orderedOn: date,
          status: 'Livré',
          totalCents: price,
          currency: 'EUR',
          detailsStatus: 'available',
          lines: [line(price)]
        }
      ])
    }
    function invoice(id: string, date: string, price: number) {
      db.prepare(`
        INSERT INTO invoices (id, supplierId, currency, pdf, source, fileName)
        VALUES (?, ?, 'EUR', X'00', 'manual', 'test.pdf')
      `).run(id, supplierId)
      writeSupplierInvoiceAnalysis(db, supplierId, id, {
        status: 'complete',
        documentType: 'invoice',
        number: id,
        issuedOn: date,
        totalHtCents: price,
        totalTtcCents: null,
        lines: [{ ...line(price), page: 2 }]
      })
    }
    order('CMD-1', '2026-11-01', 1000, 'portal')
    invoice('FAC-1', '2026-11-02', 1000)
    invoice('FAC-HEURE-INCONNUE', '2026-11-03', 9900)
    order('CMD-RECONSTITUEE', '2026-11-04', 9900, 'invoice')
    invoice('FAC-2', '2026-11-05', 1000)
    db.exec(`
      INSERT INTO priceObservations (supplierId, reference, revision, name, unit, amountCents,
        currency, observedAt, taxBasis, packaging)
      VALUES
        ('halal-food-service', 'POIS6', 0, 'Pois chiches 6x500g', 'colis', 1200,
          'EUR', '2026-11-03T12:00:00.000Z', 'HT', '6 × 500 g'),
        ('halal-food-service', 'POIS6', 1, 'Pois chiches 6x500g', 'colis', 1200,
          'EUR', '2026-11-04T12:00:00.000Z', 'HT', '6 × 500 g'),
        ('halal-food-service', 'POIS6', 2, 'Pois chiches 6x500g', 'colis', 1500,
          'EUR', '2026-11-06T12:00:00.000Z', 'TTC', '6 × 500 g')
    `)
    const now = new Date('2026-11-07T12:00:00.000Z')
    const movements = readSupplierTimelineMovements(db, [supplierId], 'all', now)
    expect(
      movements.map(({ observedAt, previousObservedAt, amountCents, previousAmountCents }) => [
        observedAt,
        previousObservedAt,
        amountCents,
        previousAmountCents
      ])
    ).toEqual([
      ['2026-11-05', '2026-11-03T12:00:00.000Z', 1000, 1200],
      ['2026-11-03T12:00:00.000Z', '2026-11-01', 1200, 1000]
    ])
    const query = { source: 'invoice', supplierId, documentId: 'FAC-2', line: 1 } as const
    expect(readSupplierTimelineMovement(db, query, now)).toMatchObject({
      amountMicros: 10_000_000,
      previousAmountMicros: 12_000_000
    })
    expect(readSupplierTimelineSeries(db, query, now)).toEqual([
      { observedAt: '2026-11-01', amountMicros: 10_000_000, selected: false },
      { observedAt: '2026-11-03T12:00:00.000Z', amountMicros: 12_000_000, selected: false },
      { observedAt: '2026-11-05', amountMicros: 10_000_000, selected: true }
    ])
  } finally {
    db.close()
  }
})
