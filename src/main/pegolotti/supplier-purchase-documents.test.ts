import { expect, it } from 'vitest'
import type { PegolottiInvoiceAnalysis, PegolottiLiveSupplierId } from '../../shared/pegolotti'
import Database from '../sqlite/sync-database'
import {
  initializeSupplierInvoiceAnalysisSchema,
  writeSupplierInvoiceAnalysisInTransaction
} from './supplier-invoice-analysis-store'
import { initializeSupplierOrderSchema, writeSupplierOrders } from './supplier-orders'
import { readSupplierPurchases } from './supplier-purchase-documents'
import { initializeSupplierSchema } from './supplier-schema'

function saveInvoice(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  id: string,
  analysis: Pick<PegolottiInvoiceAnalysis, 'issuedOn' | 'number' | 'lines' | 'orderReference'>,
  reconstruct = false
) {
  db.prepare(
    "INSERT INTO invoices(id, supplierId, currency, pdf, source, fileName) VALUES (?, ?, 'EUR', ?, 'manual', ?)"
  ).run(id, supplierId, Buffer.from(analysis.number ?? ''), `${id}.pdf`)
  writeSupplierInvoiceAnalysisInTransaction(
    db,
    supplierId,
    id,
    {
      documentType: 'invoice',
      status: 'complete',
      totalHtCents: null,
      totalTtcCents: null,
      ...analysis
    },
    reconstruct ? 'invoice' : undefined
  )
}

it('uses stored portal and reconstructed orders without promoting isolated invoices to orders', (ctx) => {
  const db = new Database(':memory:')
  ctx.onTestFinished(() => db.close())
  initializeSupplierSchema(db)
  initializeSupplierOrderSchema(db)
  initializeSupplierInvoiceAnalysisSchema(db, [])
  db.exec("INSERT INTO suppliers(id) VALUES ('metro'), ('halal-food-service')")
  const line = {
    page: 1,
    name: 'Oignons',
    reference: 'OO1',
    quantity: 1,
    unitPriceCents: 300,
    totalCents: 300,
    taxBasis: 'HT' as const
  }
  writeSupplierOrders(db, 'halal-food-service', [
    {
      id: 'portal-native',
      reference: 'PORTAL-42',
      orderedOn: '2026-11-10',
      status: null,
      totalCents: null,
      currency: 'EUR',
      detailsStatus: 'available',
      lines: [line]
    }
  ])
  saveInvoice(
    db,
    'metro',
    'z-stored-order',
    { number: 'N1', issuedOn: '2026-11-11', lines: [line] },
    true
  )
  saveInvoice(db, 'metro', 'a-duplicate-pdf', {
    number: 'N1',
    issuedOn: '2026-11-11',
    lines: [line]
  })
  saveInvoice(db, 'metro', 'missing-order', { number: 'N2', issuedOn: '2026-11-12', lines: [line] })
  saveInvoice(db, 'metro', 'empty-order', { number: 'N3', issuedOn: '2026-11-13', lines: [] }, true)
  db.prepare('UPDATE supplierOrders SET linesJson = ? WHERE id = ?').run(
    JSON.stringify([{ ...line, quantity: 2 }]),
    'invoice-z-stored-order'
  )

  const { purchases, invoicesToReview } = readSupplierPurchases(db)
  expect(purchases).toMatchObject([
    {
      order: {
        id: 'portal-native',
        reference: 'PORTAL-42',
        provenance: 'portal',
        label: 'Commande PORTAL-42',
        date: '2026-11-10',
        lines: [{ quantity: 1 }]
      },
      invoices: []
    },
    {
      order: {
        id: 'invoice-z-stored-order',
        reference: null,
        provenance: 'reconstructed',
        label: 'Commande reconstituée',
        date: '2026-11-11',
        lines: [{ quantity: 2 }]
      },
      invoices: [{ id: 'z-stored-order', lines: [{ quantity: 1 }] }]
    }
  ])
  expect(invoicesToReview.toSorted()).toEqual(['2026-11-12', '2026-11-13'])
})

it('links the explicit supplier order reference only when it identifies one eligible portal order', (ctx) => {
  const db = new Database(':memory:')
  ctx.onTestFinished(() => db.close())
  initializeSupplierSchema(db)
  initializeSupplierOrderSchema(db)
  initializeSupplierInvoiceAnalysisSchema(db, [])
  const supplierId = 'connector-0123456789abcdef'
  db.prepare("INSERT INTO suppliers(id) VALUES ('metro'), (?)").run(supplierId)
  const line = {
    page: 1,
    name: 'Carottes',
    reference: 'C1',
    quantity: 1,
    unitPriceCents: 200,
    totalCents: 200,
    taxBasis: 'HT' as const
  }
  const order = {
    orderedOn: '2026-11-20',
    status: null,
    totalCents: 200,
    currency: 'EUR' as const,
    detailsStatus: 'available' as const,
    lines: [line]
  }
  writeSupplierOrders(db, supplierId, [
    { ...order, id: 'exact-portal', reference: 'REF-42' },
    { ...order, id: 'canceled-portal', reference: 'REF-43', status: 'Annulée' },
    { ...order, id: 'ambiguous-one', reference: 'REF-44' },
    { ...order, id: 'ambiguous-two', reference: ' REF-44 ' }
  ])
  writeSupplierOrders(db, 'metro', [{ ...order, id: 'metro-only', reference: 'REF-45' }])
  for (const [id, orderReference, day] of [
    ['matched', ' ref-42 ', '2026-11-21'],
    ['canceled', 'REF-43', '2026-11-22'],
    ['ambiguous', 'REF-44', '2026-11-23']
  ] as const) {
    saveInvoice(
      db,
      supplierId,
      id,
      { number: id, issuedOn: day, orderReference, lines: [line] },
      true
    )
  }
  saveInvoice(db, supplierId, 'other-supplier', {
    number: 'other-supplier',
    issuedOn: '2026-11-24',
    orderReference: 'REF-45',
    lines: [line]
  })

  const { purchases, invoicesToReview } = readSupplierPurchases(db)
  const evidence = purchases.map(({ order: { id }, invoices }) => [
    id,
    invoices.map(({ id: invoiceId }) => invoiceId)
  ])
  expect(evidence).toEqual([
    ['exact-portal', ['matched']],
    ['ambiguous-one', []],
    ['ambiguous-two', []],
    ['metro-only', []]
  ])
  expect(invoicesToReview.toSorted()).toEqual(['2026-11-22', '2026-11-23', '2026-11-24'])
})

it('counts a merged monthly order apart instead of as another purchase', (ctx) => {
  const db = new Database(':memory:')
  ctx.onTestFinished(() => db.close())
  initializeSupplierSchema(db)
  initializeSupplierOrderSchema(db)
  initializeSupplierInvoiceAnalysisSchema(db, [])
  const supplierId = 'connector-0123456789abcdef'
  db.prepare('INSERT INTO suppliers(id) VALUES (?)').run(supplierId)
  const order = {
    currency: 'EUR' as const,
    totalCents: 2000,
    detailsStatus: 'available' as const,
    lines: [
      {
        name: 'Tarte',
        reference: 'P',
        quantity: 10,
        unitPriceCents: 200,
        totalCents: 2000,
        taxBasis: 'HT' as const
      }
    ]
  }
  writeSupplierOrders(db, supplierId, [
    { ...order, id: 'shipped', reference: 'A', orderedOn: '2026-11-05', status: 'Expédié' },
    {
      ...order,
      id: 'merged',
      reference: 'B',
      orderedOn: '2026-11-30',
      status: 'Commande Fusionnée'
    }
  ])

  const { purchases, mergedOrders } = readSupplierPurchases(db)
  expect(purchases.map(({ order: { id } }) => id)).toEqual(['shipped'])
  expect(mergedOrders).toEqual(['2026-11-30'])
})
