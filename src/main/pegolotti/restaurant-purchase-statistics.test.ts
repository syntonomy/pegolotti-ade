import { expect, it, vi } from 'vitest'
import type { PegolottiInvoiceAnalysis, PegolottiOrderLine } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import Database from '../sqlite/sync-database'
import { initializeRestaurantStoreSchema, RestaurantStore } from './restaurant-store'
import { readRestaurantPurchaseStatistics } from './restaurant-purchase-statistics'
import { projectRestaurantOrderLineLinks } from './restaurant-order-line-links'
import { compareReferencePacks } from './restaurant-store-reference-history'
import {
  initializeSupplierInvoiceAnalysisSchema,
  writeSupplierInvoiceAnalysis
} from './supplier-invoice-analysis-store'
import { initializeSupplierOrderSchema, writeSupplierOrders } from './supplier-orders'
import { initializeSupplierSchema } from './supplier-schema'
import { readSupplierPurchases } from './supplier-purchase-documents'

it('compares documented quantities inside supplier sale units', () => {
  const offer = (name: string, packaging?: string, brand?: string): PegolottiCatalogueProduct => ({
    supplierId: 'metro',
    id: name,
    name,
    packaging,
    brand,
    observedAt: '2026-10-01T10:00:00Z'
  })
  expect(
    compareReferencePacks(
      offer('Heinz Sauce Worcestershire 568 ml', '1 Pièce', 'HEINZ'),
      offer('Heinz Sauce Worcestershire 4 L', '1 Pièce', 'HEINZ')
    )
  ).toBe('autre_conditionnement')
  expect(
    compareReferencePacks(
      offer('Cristaline Eau de source naturelle 50 cl', '24 par carton', 'CRISTALINE'),
      offer('CRISTALINE 50CLX24')
    )
  ).toBe('identique')
  expect(
    compareReferencePacks(
      offer('JET Gant nitrile noir taille L x 100', '1 Pièce', 'JET'),
      offer('METRO PROFESSIONAL Gant nitrile noir taille L x 100', '1 Pièce', 'METRO PROFESSIONAL')
    )
  ).toBeUndefined()
})

it('keeps the reference that was preferred when each order was placed', () => {
  const db = new Database(':memory:')
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date(2026, 9, 1, 12))
    const supplier = 'halal-food-service'
    initializeSupplierSchema(db)
    initializeSupplierOrderSchema(db)
    initializeSupplierInvoiceAnalysisSchema(db, [])
    initializeRestaurantStoreSchema(db)
    db.prepare('INSERT INTO suppliers(id) VALUES (?)').run(supplier)
    const catalogue = db.prepare(`
      INSERT INTO supplierCatalogueProducts(supplierId, id, scanId, label, keywords, document)
      VALUES (?, ?, 'one', ?, ?, ?)
    `)
    const store = new RestaurantStore(
      (operation) => operation(db),
      () => [supplier]
    )
    const product = store.createProduct({ name: 'Cola en canette', unit: 'l' })
    for (const [reference, packaging] of [
      ['COLA12', '12 × 33 cl'],
      ['COLA24', '24 × 33 cl'],
      ['OTHER12', '12 × 33 cl']
    ]) {
      catalogue.run(
        supplier,
        reference!,
        reference!,
        reference!,
        JSON.stringify({
          id: reference,
          supplierId: supplier,
          name: reference,
          reference,
          packaging
        })
      )
    }
    const link = (
      id: string,
      relationship: 'identique' | 'autre_conditionnement' | 'alternative'
    ) =>
      store
        .linkOffer({
          productId: product.id,
          supplierId: supplier,
          supplierProductId: id,
          kind: relationship === 'alternative' ? 'alternative' : 'exact',
          relationship,
          quantityPerPack: id === 'COLA24' ? 7.92 : 3.96
        })
        .offers.find((offer) => offer.supplierProductId === id)!
    link('COLA12', 'identique')
    const case24 = link('COLA24', 'autre_conditionnement')
    const other = link('OTHER12', 'alternative')
    expect(
      store
        .setAlternativeComment(product.id, other.id, 'En cas de rupture.')
        .offers.find((offer) => offer.id === other.id)?.usageComment
    ).toBe('En cas de rupture.')
    vi.setSystemTime(new Date(2026, 9, 12, 12))
    store.setDefaultOffer(product.id, case24.id)
    const purchase = (orderedOn: string, reference: string, promotion?: boolean) => ({
      id: orderedOn,
      reference: `ORDER-${orderedOn}`,
      orderedOn,
      status: 'Livré',
      totalCents: 900,
      currency: 'EUR' as const,
      detailsStatus: 'available' as const,
      lines: [
        {
          name: reference === 'COLA24' ? 'Cola 24x33cl' : 'Cola 12x33cl',
          reference,
          quantity: 1,
          unitPriceCents: 900,
          totalCents: 900,
          taxBasis: 'HT' as const,
          promotion
        }
      ]
    })
    writeSupplierOrders(db, supplier, [
      purchase('2026-10-04', 'COLA12'),
      purchase('2026-10-08', 'COLA24'),
      purchase('2026-10-12', 'COLA12'),
      purchase('2026-10-14', 'COLA12'),
      purchase('2026-10-16', 'COLA24', true),
      purchase('2026-10-18', 'OTHER12', true)
    ])
    vi.setSystemTime(new Date(2026, 9, 20, 12))
    store.invalidatePurchases()
    const [summary] = store.purchaseStatistics('all', product.id).products
    expect(
      summary?.evidence.map(({ lines }) =>
        lines?.map(({ reference, referenceRelation, defaultReference, promotion }) => [
          reference,
          referenceRelation,
          defaultReference?.reference,
          promotion ?? false
        ])
      )
    ).toEqual([
      [['OTHER12', 'alternative', 'COLA24', true]],
      [['COLA24', 'default', 'COLA24', true]],
      [['COLA12', 'autre_conditionnement', 'COLA24', false]],
      [['COLA12', undefined, undefined, false]],
      [['COLA24', 'autre_conditionnement', 'COLA12', false]],
      [['COLA12', 'default', 'COLA12', false]]
    ])
  } finally {
    vi.useRealTimers()
    db.close()
  }
})

it('counts an invoiced order once and only normalizes quantities and spend supported by the lines', () => {
  const db = new Database(':memory:')
  try {
    const supplier = 'halal-food-service'
    initializeSupplierSchema(db)
    initializeSupplierOrderSchema(db)
    initializeSupplierInvoiceAnalysisSchema(db, [])
    initializeRestaurantStoreSchema(db)
    db.prepare('INSERT INTO suppliers(id) VALUES (?)').run(supplier)
    const insertOffer = db.prepare(`
      INSERT INTO supplierCatalogueProducts (supplierId, id, scanId, label, keywords, document)
      VALUES (?, ?, 'one', 'pois', 'pois', ?)
    `)
    for (const [id, reference] of [
      ['exact', 'POIS6'],
      ['alternative', 'HARICOT6']
    ]) {
      insertOffer.run(
        supplier,
        id,
        JSON.stringify({ name: 'Pois chiches', reference, packaging: '6 × 500 g' })
      )
    }
    const store = new RestaurantStore(
      (operation) => operation(db),
      () => ['metro']
    )
    const product = store.createProduct({ name: 'Pois chiches', unit: 'kg' })
    store.linkOffer({
      productId: product.id,
      supplierId: supplier,
      supplierProductId: 'exact',
      kind: 'exact',
      quantityPerPack: 3
    })
    store.linkOffer({
      productId: product.id,
      supplierId: supplier,
      supplierProductId: 'alternative',
      kind: 'alternative',
      quantityPerPack: 3
    })
    const line: PegolottiOrderLine = {
      name: 'Pois chiches 6x500g',
      reference: 'POIS6',
      quantity: 2,
      unitPriceCents: 700,
      totalCents: 1400,
      taxBasis: 'HT'
    }
    writeSupplierOrders(db, supplier, [
      {
        id: 'order-native',
        reference: 'ORDER-10',
        orderedOn: '2026-11-15',
        status: 'Livré',
        totalCents: 1400,
        currency: 'EUR',
        detailsStatus: 'available',
        lines: [line]
      },
      {
        id: 'order-unknown',
        reference: 'ORDER-11',
        orderedOn: '2026-11-16',
        status: 'Livré',
        totalCents: 3400,
        currency: 'EUR',
        detailsStatus: 'available',
        lines: [
          { ...line, name: 'Pois chiches 12x500g', taxBasis: null },
          { ...line, reference: 'HARICOT6' }
        ]
      },
      {
        id: 'order-reconstructed',
        reference: 'ORDER-12',
        orderedOn: '2026-11-16',
        status: 'Livré',
        totalCents: 1400,
        currency: 'EUR',
        detailsStatus: 'available',
        lines: [line],
        source: 'invoice'
      }
    ])
    const pdf = db.prepare(`INSERT INTO invoices (id, supplierId, currency, pdf, source, fileName)
      VALUES (?, ?, 'EUR', ?, 'manual', ?)`)
    function invoice(id: string, bytes: number, analysis: PegolottiInvoiceAnalysis): void {
      pdf.run(id, supplier, new Uint8Array([bytes]), `${id}.pdf`)
      writeSupplierInvoiceAnalysis(db, supplier, id, analysis)
    }
    const analysis: PegolottiInvoiceAnalysis = {
      documentType: 'invoice',
      status: 'partial',
      number: 'FACT-42',
      orderReference: 'ORDER-10',
      issuedOn: '2026-11-18',
      totalHtCents: 1200,
      totalTtcCents: null,
      lines: [
        { ...line, unitPriceCents: 600, totalCents: 1200, page: 1 },
        { ...line, name: 'Produit seulement facturé', reference: 'INVOICE-ONLY', page: 1 }
      ]
    }
    invoice('linked-file', 1, analysis)
    invoice('copy-file', 1, { ...analysis, status: 'complete', orderReference: undefined })
    invoice('collision-file', 2, {
      ...analysis,
      status: 'complete',
      orderReference: undefined,
      lines: [{ ...line, quantity: 60, totalCents: 42_000, page: 1 }]
    })
    invoice('credit-file', 3, { ...analysis, documentType: 'credit-note', number: 'AVOIR-42' })
    pdf.run('unknown-file', supplier, new Uint8Array([4]), 'unknown.pdf')

    db.exec('BEGIN IMMEDIATE')
    projectRestaurantOrderLineLinks(db, readSupplierPurchases(db).purchases)
    db.exec('COMMIT')
    expect(
      db
        .prepare(
          'SELECT orderId, orderLineNumber, invoiceLineNumber FROM restaurantOrderInvoiceLineLinks'
        )
        .all()
    ).toEqual([{ orderId: 'order-native', orderLineNumber: 1, invoiceLineNumber: 1 }])

    const { products, ...coverage } = readRestaurantPurchaseStatistics(
      db,
      '7',
      new Date(2026, 10, 20, 12)
    )
    expect(coverage).toMatchObject({
      purchases: 2,
      matchedLines: 2,
      unmatchedLines: 1,
      creditsExcluded: 1,
      invoicesToReview: 2
    })
    expect(products).toMatchObject([
      {
        product: { name: 'Pois chiches' },
        purchases: 2,
        quantity: 6,
        amountHtCents: 1200,
        quantityUnknown: 1,
        amountHtUnknown: 1,
        evidence: [
          {
            date: '2026-11-16',
            labels: ['Commande ORDER-11'],
            quantity: null,
            amountHtCents: null
          },
          {
            date: '2026-11-15',
            orderId: 'order-native',
            labels: ['Commande ORDER-10'],
            quantity: 6,
            amountHtCents: 1200
          }
        ]
      }
    ])
    const focused = readRestaurantPurchaseStatistics(
      db,
      '7',
      new Date(2026, 10, 20, 12),
      products[0]!.product.id
    )
    const original = focused.products[0]?.evidence.find(({ orderId }) => orderId === 'order-native')
      ?.lines?.[0]
    expect(original).toMatchObject({
      unitPriceMicros: 6_000_000,
      amountHtCents: 1200,
      originalLine: {
        name: 'Pois chiches 6x500g',
        reference: 'POIS6',
        quantity: 2,
        unitPriceCents: 700,
        totalCents: 1400
      }
    })
  } finally {
    db.close()
  }
})
