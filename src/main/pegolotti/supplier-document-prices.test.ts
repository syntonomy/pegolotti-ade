import { expect, it } from 'vitest'
import type { PegolottiInvoiceAnalysis, PegolottiOrder } from '../../shared/pegolotti'
import Database from '../sqlite/sync-database'
import {
  readSupplierDocumentPriceMovement,
  readSupplierDocumentPriceMovements
} from './supplier-document-prices'
import {
  initializeSupplierInvoiceAnalysisSchema,
  writeSupplierInvoiceAnalysis
} from './supplier-invoice-analysis-store'
import { initializeSupplierOrderSchema, writeSupplierOrders } from './supplier-orders'
import { readCataloguePriceLinks, readSupplierPriceSeries } from './supplier-price-history'
import { initializeSupplierSchema } from './supplier-schema'

it('compares documented unit prices independently by source while ignoring reconstructed orders and credits', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    initializeSupplierOrderSchema(db)
    initializeSupplierInvoiceAnalysisSchema(db, [])
    const supplier = 'halal-food-service'
    db.exec(`INSERT INTO suppliers (id) VALUES ('halal-food-service')`)
    db.prepare(`
      INSERT INTO supplierCatalogueProducts (supplierId, id, scanId, label, keywords, document)
      VALUES (?, 'pois-6', 'one', 'pois', 'pois', ?)
    `).run(
      supplier,
      JSON.stringify({ reference: 'POIS6', name: 'Pois chiches', packaging: '6 × 500 g' })
    )
    const baseLine = {
      name: 'Pois chiches 6x500g',
      reference: 'POIS6',
      quantity: 1,
      taxBasis: 'HT'
    } as const
    const writeOrder = (
      id: string,
      date: string,
      amount: number,
      source: PegolottiOrder['source'] = 'portal',
      line: Partial<PegolottiOrder['lines'][number]> = {}
    ) =>
      writeSupplierOrders(db, supplier, [
        {
          id,
          source,
          orderedOn: date,
          reference: id,
          status: 'Livré',
          totalCents: amount,
          currency: 'EUR',
          detailsStatus: 'available',
          lines: [{ ...baseLine, unitPriceCents: amount, totalCents: amount, ...line }]
        }
      ])
    writeOrder('ORD-1', '2026-11-01', 100)
    writeOrder('ORD-2', '2026-11-19', 120, 'portal', { quantity: 2, totalCents: 240 })
    writeOrder('ORD-2', '2026-11-19', 120, 'portal', { quantity: 2, totalCents: 240 })
    writeOrder('ORD-3', '2026-11-20', 300, 'portal', { quantity: null })
    writeOrder('ORD-STABLE', '2026-11-20', 120)
    const transport = { name: 'FRAIS DE TRANSPORT (ventes)', reference: 'LIVRAISON' }
    writeOrder('LIV-1', '2026-11-17', 1000, 'portal', transport)
    writeOrder('LIV-2', '2026-11-20', 1200, 'portal', transport)
    writeOrder('reconstructed', '2026-11-20', 999, 'invoice')
    const unlabeledTax = { name: 'Riz 5 kg', reference: 'RIZ-5', taxBasis: null }
    writeOrder('RIZ-1', '2026-11-01', 430, 'portal', unlabeledTax)
    writeOrder('RIZ-HT', '2026-11-15', 515, 'portal', { ...unlabeledTax, taxBasis: 'HT' })
    writeOrder('RIZ-2', '2026-11-20', 475, 'portal', unlabeledTax)
    writeOrder('RIZ-ANCIEN', '2026-07-01', 410, 'portal', unlabeledTax)

    const insertPdf = db.prepare(`
      INSERT INTO invoices (id, supplierId, currency, pdf, source, fileName)
      VALUES (?, ?, 'EUR', X'00', 'manual', 'manuelle.pdf')
    `)
    function writeInvoice(
      number: string,
      issuedOn: string,
      decimal: string,
      total: number,
      extra: Partial<PegolottiInvoiceAnalysis['lines'][number]> = {},
      documentType: PegolottiInvoiceAnalysis['documentType'] = 'invoice'
    ): void {
      insertPdf.run(number, supplier)
      writeSupplierInvoiceAnalysis(db, supplier, number, {
        status: 'partial',
        documentType,
        number,
        issuedOn,
        totalHtCents: total,
        totalTtcCents: null,
        lines: [
          {
            ...baseLine,
            page: 2,
            unitPriceCents: null,
            unitPriceDecimal: decimal,
            totalCents: total,
            ...extra
          }
        ]
      })
    }
    writeInvoice('FAC-1', '2026-11-01', '1.300000', 130, { printedPackQuantity: '6,00' })
    writeInvoice('FAC-2', '2026-11-15', '1.300001', 130, { printedPackQuantity: '6' })
    writeInvoice('FAC-2-BIS', '2026-11-15', '1.300001', 130, { printedPackQuantity: '6', page: 4 })
    writeInvoice('FAC-EMBALLAGE', '2026-11-20', '4.300000', 430, { printedPackQuantity: '4' })
    writeInvoice('FAC-3', '2026-11-16', '1.500000', 150)
    writeInvoice('FAC-4', '2026-11-16', '1.900000', 190)
    writeInvoice('FAC-5', '2026-11-17', '1.800000', 180)
    writeInvoice('FAC-6', '2026-11-18', '1.800000', 180)
    writeInvoice('FAC-7', '2026-11-19', '1.950000', 195, { name: 'Pois chiches 12x500g' })
    writeInvoice('FAC-8', '2026-11-19', '1.970000', 197, { taxBasis: null })
    writeInvoice('AVOIR-1', '2026-11-20', '1.990000', 199, {}, 'credit-note')
    const unreferenced = { name: 'Sel fin 1 kg', reference: null }
    writeInvoice('SEL-1', '2026-11-01', '2.190000', 219, unreferenced)
    writeInvoice('SEL-AUTRE', '2026-11-15', '5.200000', 520, {
      ...unreferenced,
      name: 'Sel fin 5 kg'
    })
    writeInvoice('SEL-2', '2026-11-17', '0.000000', 0, unreferenced)
    writeInvoice('LIV-3', '2026-11-18', '8.000000', 800, transport)
    writeInvoice('LIV-4', '2026-11-19', '9.000000', 900, transport)

    const reference = new Date(2026, 10, 20, 18)
    const ordered = readSupplierDocumentPriceMovements(db, [supplier], 7, 'order', reference)
    const invoiced = readSupplierDocumentPriceMovements(db, [supplier], 7, 'invoice', reference)
    expect(
      ordered.map(({ document, previousDocument, amountMicros, previousAmountMicros }) => [
        document.label,
        document.date,
        previousDocument.label,
        amountMicros,
        previousAmountMicros
      ])
    ).toEqual([
      ['RIZ-2', '2026-11-20', 'RIZ-1', 4_750_000, 4_300_000],
      ['ORD-2', '2026-11-19', 'ORD-1', 1_200_000, 1_000_000]
    ])
    expect(ordered[1]).toMatchObject({
      document: { quantity: 2, totalCents: 240 },
      previousDocument: { quantity: 1, totalCents: 100 }
    })
    expect(
      invoiced.map(({ document, previousDocument, amountMicros, previousAmountMicros }) => [
        document.label,
        document.date,
        document.page,
        previousDocument.label,
        amountMicros,
        previousAmountMicros
      ])
    ).toEqual([
      ['SEL-2', '2026-11-17', 2, 'SEL-1', 0, 2_190_000],
      ['FAC-2', '2026-11-15', 2, 'FAC-1', 1_300_001, 1_300_000]
    ])
    expect(invoiced[1]).toMatchObject({
      document: { printedPackQuantity: '6' },
      previousDocument: { printedPackQuantity: '6,00' }
    })

    expect(
      readSupplierDocumentPriceMovements(db, [supplier], 'all', 'order', reference).map(
        ({ document }) => document.label
      )
    ).toEqual(['RIZ-2', 'ORD-2', 'RIZ-1'])
    const orderedSeries = readSupplierPriceSeries(
      db,
      [supplier],
      { supplierId: supplier, source: 'order', documentId: 'ORD-2', line: 1 },
      reference
    )
    expect(
      orderedSeries.map((point) => [point.document?.label, point.amountMicros, point.selected])
    ).toEqual([
      ['ORD-1', 1_000_000, false],
      ['ORD-2', 1_200_000, true],
      ['ORD-STABLE', 1_200_000, false]
    ])
    const invoicedSeries = readSupplierPriceSeries(
      db,
      [supplier],
      { supplierId: supplier, source: 'invoice', documentId: 'FAC-2', line: 1 },
      reference
    )
    expect(
      invoicedSeries.map((point) => [point.document?.label, point.amountMicros, point.selected])
    ).toEqual([
      ['FAC-1', 1_300_000, false],
      ['FAC-2', 1_300_001, true]
    ])
    const invoiceProof = {
      supplierId: supplier,
      source: 'invoice',
      documentId: 'FAC-2-BIS',
      line: 1
    } as const
    expect(readSupplierDocumentPriceMovement(db, invoiceProof, reference)).toMatchObject({
      document: { id: 'FAC-2-BIS', line: 1, page: 4 },
      previousDocument: { id: 'FAC-1', line: 1, page: 2 },
      amountMicros: 1_300_001,
      previousAmountMicros: 1_300_000
    })
    expect(
      readSupplierPriceSeries(db, [supplier], invoiceProof, reference).filter(
        ({ selected }) => selected
      )
    ).toMatchObject([{ document: { id: 'FAC-2-BIS', line: 1, page: 4 }, amountMicros: 1_300_001 }])
    expect(
      readSupplierDocumentPriceMovement(db, { ...invoiceProof, source: 'order' }, reference)
    ).toBeNull()
    expect(
      readSupplierDocumentPriceMovement(db, { ...invoiceProof, line: 2 }, reference)
    ).toBeNull()
    for (const documentId of ['FAC-3', 'FAC-4', 'FAC-5', 'FAC-8', 'LIV-4', 'AVOIR-1']) {
      expect(
        readSupplierDocumentPriceMovement(db, { ...invoiceProof, documentId }, reference)
      ).toBeNull()
    }
    expect(
      readSupplierDocumentPriceMovement(
        db,
        { ...invoiceProof, source: 'order', documentId: 'ORD-2' },
        reference
      )
    ).toMatchObject({
      amountMicros: 1_200_000,
      previousAmountMicros: 1_000_000,
      document: { id: 'ORD-2', line: 1 },
      previousDocument: { id: 'ORD-1', line: 1 }
    })
    const product = {
      id: 'pois-6',
      supplierId: supplier,
      reference: 'POIS6',
      name: 'Pois chiches',
      packaging: '6 × 500 g',
      taxBasis: 'HT',
      observedAt: '2026-11-20T10:00:00.000Z'
    } as const
    db.exec(`INSERT INTO priceObservations (supplierId, reference, revision, name, unit,
      amountCents, currency, observedAt, taxBasis, packaging) VALUES
      ('halal-food-service', 'POIS6', 7, 'Pois chiches', 'colis', 175, 'EUR', '2026-11-14T12:00:00.000Z', 'HT', '6 × 500 g'),
      ('halal-food-service', 'POIS6', 8, 'Pois chiches', 'colis', 195, 'EUR', '2026-11-19T12:00:00.000Z', 'HT', '6 × 500 g'),
      ('halal-food-service', 'POIS6', 9, 'Pois chiches', 'colis', 335, 'EUR', '2026-11-20T12:00:00.000Z', 'HT', '12 × 500 g')`)
    const scope = { profileId: 'restaurant', supplierId: supplier }
    expect(readCataloguePriceLinks(db, scope.profileId, product, reference)).toEqual([
      {
        source: 'portal',
        observedAt: '2026-11-19T12:00:00.000Z',
        focus: { ...scope, reference: 'POIS6', revision: 8 }
      },
      {
        source: 'order',
        observedAt: '2026-11-19',
        focus: { ...scope, source: 'order', documentId: 'ORD-2', line: 1 }
      },
      {
        source: 'invoice',
        observedAt: '2026-11-15',
        focus: { ...scope, source: 'invoice', documentId: 'FAC-2', line: 1 }
      }
    ])
    expect(
      readCataloguePriceLinks(
        db,
        scope.profileId,
        { ...product, fulfillment: 'pickup' },
        reference
      ).map(({ source }) => source)
    ).toEqual(['order', 'invoice'])
    db.exec(`INSERT INTO supplierCatalogueProducts (supplierId, id, scanId, label, keywords, document)
      SELECT supplierId, 'same-code', scanId, label, keywords, document FROM supplierCatalogueProducts
      WHERE supplierId = 'halal-food-service' AND id = 'pois-6'`)
    expect(readCataloguePriceLinks(db, scope.profileId, product, reference)).toEqual([])
  } finally {
    db.close()
  }
})
