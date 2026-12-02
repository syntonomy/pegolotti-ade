import { expect, it } from 'vitest'
import type { PegolottiInvoiceAnalysis } from '../../shared/pegolotti'
import Database from '../sqlite/sync-database'
import { readSupplierCataloguePage } from './supplier-catalogue-query'
import {
  initializeSupplierInvoiceAnalysisSchema,
  writeSupplierInvoiceAnalysis
} from './supplier-invoice-analysis-store'
import { initializeSupplierOrderSchema } from './supplier-orders'
import {
  readSupplierPromotionPeriods,
  recordSupplierPromotionPeriods
} from './supplier-promotion-periods'
import { initializeSupplierSchema } from './supplier-schema'

it('records one closed invoice period per product and day and retires corrected evidence', () => {
  const db = new Database(':memory:')
  const supplierId = 'metro'
  const date = '2026-11-02'
  const portalTime = '2026-11-01T09:00:00.000Z'
  const product = {
    supplierId,
    id: 'catalogue-1',
    reference: 'ART-1',
    name: 'Thé vert 500g',
    observedAt: portalTime
  }
  const markedLine: PegolottiInvoiceAnalysis['lines'][number] = {
    page: 1,
    reference: 'ART-1',
    name: 'Thé vert 500g',
    quantity: 1,
    unitPriceCents: null,
    unitPriceDecimal: '5.231000',
    totalCents: 523,
    taxBasis: 'HT',
    promotion: true
  }
  try {
    initializeSupplierSchema(db)
    initializeSupplierOrderSchema(db)
    initializeSupplierInvoiceAnalysisSchema(db, [])
    db.exec("INSERT INTO suppliers (id) VALUES ('metro')")
    db.prepare(`
      INSERT INTO supplierCatalogueProducts (supplierId, id, scanId, label, keywords, document)
      VALUES (?, ?, 'scan', 'the vert', 'the vert', ?)
    `).run(supplierId, product.id, JSON.stringify(product))
    recordSupplierPromotionPeriods(db, supplierId, {
      store: '001',
      checkedAt: portalTime,
      complete: true,
      offers: [
        {
          id: product.id,
          label: 'the vert',
          keywords: 'the vert',
          document: JSON.stringify({ ...product, promotion: 'active' })
        }
      ]
    })
    const register = db.prepare(`
      INSERT INTO invoices (id, supplierId, source, fileName, currency, pdf)
      VALUES (?, ?, 'manual', 'test.pdf', 'EUR', X'00')
    `)
    register.run('facture-a', supplierId)
    register.run('facture-b', supplierId)
    const save = (id: string, lines: PegolottiInvoiceAnalysis['lines']) =>
      writeSupplierInvoiceAnalysis(db, supplierId, id, {
        status: 'partial',
        documentType: 'invoice',
        number: id,
        issuedOn: date,
        totalHtCents: null,
        totalTtcCents: null,
        lines
      })
    const getCycles = () => readSupplierPromotionPeriods(db, supplierId, product.id)
    const recordedInvoicePeriod = {
      firstSeenAt: date,
      lastSeenAt: date,
      endedAt: date,
      source: 'invoice',
      amountMicros: 5_231_000,
      taxBasis: 'HT'
    }
    const openPortalPeriod = {
      firstSeenAt: portalTime,
      lastSeenAt: portalTime,
      endedAt: null,
      store: '001'
    }
    save('facture-a', [markedLine])
    save('facture-b', [
      markedLine,
      { ...markedLine, reference: 'ART-SANS-CATALOGUE', name: 'Sel de mer 500g' },
      { ...markedLine, reference: 'FRAIS', name: 'Frais de transport' }
    ])
    expect(getCycles()).toEqual([recordedInvoicePeriod, openPortalPeriod])
    const history = readSupplierCataloguePage(db, supplierId, '', 0, 10, {}, 'history')
    expect(history.total).toBe(2)
    const unmatched = history.products.find(({ reference }) => reference === 'ART-SANS-CATALOGUE')
    expect(unmatched).toMatchObject({
      name: 'Sel de mer 500g',
      availability: 'unknown',
      promotionPeriods: [recordedInvoicePeriod]
    })
    expect(unmatched).not.toHaveProperty('invoicePromotion')
    expect(readSupplierCataloguePage(db, supplierId, '', 0, 10).total).toBe(1)
    save('facture-a', [{ ...markedLine, promotion: false }])
    expect(getCycles()).toEqual([recordedInvoicePeriod, openPortalPeriod])
    save('facture-b', [{ ...markedLine, promotion: false }])
    expect(getCycles()).toEqual([openPortalPeriod])
    expect(readSupplierCataloguePage(db, supplierId, '', 0, 10, {}, 'history').total).toBe(1)
  } finally {
    db.close()
  }
})
