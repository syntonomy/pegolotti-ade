import { expect, it } from 'vitest'
import type {
  PegolottiInvoiceAnalysis,
  PegolottiLiveSupplierId,
  PegolottiSupplierId
} from '../../shared/pegolotti'
import { pegolottiInvoiceReviewSchema } from '../../shared/pegolotti-invoice-review'
import { PdfTextReaderUnavailableError } from '../google/google-pdf-text-client'
import Database from '../sqlite/sync-database'
import {
  initializeSupplierInvoiceAnalysisSchema,
  readStoredSupplierInvoice,
  readSupplierInvoiceAnalysisReference,
  writeSupplierInvoiceAnalysis
} from './supplier-invoice-analysis-store'
import { previewSupplierInvoiceReview } from './supplier-invoice-review'
import { initializeSupplierOrderSchema } from './supplier-orders'
import { initializeSupplierSchema } from './supplier-schema'

const target = { supplierId: 'metro', invoiceId: 'document-2' } as const
const recorded: PegolottiInvoiceAnalysis = {
  status: 'partial',
  documentType: 'invoice',
  number: 'F-200',
  issuedOn: '2026-11-07',
  totalHtCents: null,
  totalTtcCents: null,
  lines: []
}
const candidate: PegolottiInvoiceAnalysis = {
  ...recorded,
  status: 'complete',
  totalHtCents: 130,
  totalTtcCents: 137,
  lines: [
    {
      page: 2,
      name: 'Farine',
      reference: 'F-12',
      quantity: 1,
      unitPriceCents: null,
      unitPriceDecimal: '1.300001',
      totalCents: 130,
      taxBasis: 'HT'
    }
  ]
}

it('returns a page from the exact original and leaves the stored analysis and order intact', async () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    initializeSupplierOrderSchema(db)
    initializeSupplierInvoiceAnalysisSchema(db, [])
    db.exec("INSERT INTO suppliers(id) VALUES ('metro'), ('bullays')")
    db.exec(
      "INSERT INTO invoices(id,supplierId,currency,pdf,source,fileName) VALUES ('document-2','metro','EUR',X'010203','manual','piece.pdf')"
    )
    writeSupplierInvoiceAnalysis(db, 'metro', 'document-2', recorded, 'invoice')
    db.exec("UPDATE supplierInvoiceAnalyses SET parserVersion=2 WHERE invoiceId='document-2'")
    const storage = {
      invoice: (id: string, supplier?: PegolottiSupplierId) =>
        readStoredSupplierInvoice(db, id, ['metro', 'bullays'], supplier),
      invoiceAnalysisReference: (supplier: PegolottiLiveSupplierId, id: string) =>
        readSupplierInvoiceAnalysisReference(db, supplier, id)
    }
    const readDb = () => ({
      stored: db.prepare('SELECT * FROM supplierInvoiceAnalyses').all(),
      orders: db.prepare('SELECT * FROM supplierOrders').all(),
      document: db.prepare('SELECT pdf FROM invoices').get()
    })
    const before = readDb()
    const analyse = async () => ({ analysis: candidate, layoutDrift: false, pages: 2 })
    const result = await previewSupplierInvoiceReview(storage, target, analyse, () => true)
    expect(pegolottiInvoiceReviewSchema.parse(result)).toMatchObject({
      kind: 'invoice-review',
      status: 'proposal',
      supplierId: 'metro',
      invoiceId: 'document-2',
      sourceHash: '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81',
      recordedParserVersion: 2,
      lines: [{ name: 'Farine', page: 2, unitPriceDecimal: '1.300001', totalCents: 130 }]
    })
    expect(readDb()).toEqual(before)
    await expect(
      previewSupplierInvoiceReview(
        storage,
        { ...target, supplierId: 'bullays' },
        analyse,
        () => true
      )
    ).rejects.toThrow()
    const readerUnavailable = await previewSupplierInvoiceReview(
      storage,
      target,
      async () => {
        throw new PdfTextReaderUnavailableError(new Error('Chemin local du worker'))
      },
      () => true
    )
    expect(pegolottiInvoiceReviewSchema.parse(readerUnavailable)).toMatchObject({
      status: 'unavailable',
      diagnostic: 'reader-failure',
      sourceHash: '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81',
      recordedStatus: 'partial',
      parsedStatus: 'unavailable',
      lines: []
    })
    expect(readerUnavailable).not.toHaveProperty('confirmation', expect.anything())
    expect(JSON.stringify(readerUnavailable)).not.toContain('Chemin local du worker')
    expect(readDb()).toEqual(before)
  } finally {
    db.close()
  }
})

it.each(['original', 'analysis', 'profile'] as const)(
  'discards a preview when its %s changes during reading',
  async (change) => {
    let active = true
    let pdf = new Uint8Array([1, 2, 3])
    let baseline = { result: JSON.stringify(recorded), parserVersion: 2, parserProfile: null }
    const storage = {
      invoice: () => ({ id: target.invoiceId, pdf }),
      invoiceAnalysisReference: () => baseline
    }
    const reading = Promise.withResolvers<{
      analysis: PegolottiInvoiceAnalysis
      layoutDrift: boolean
      pages: number
    }>()
    const entered = Promise.withResolvers<void>()
    const review = previewSupplierInvoiceReview(
      storage,
      target,
      () => {
        entered.resolve()
        return reading.promise
      },
      () => active
    )
    await entered.promise
    if (change === 'original') {
      pdf = new Uint8Array([1, 2, 4])
    }
    if (change === 'analysis') {
      baseline = { ...baseline, parserVersion: 3 }
    }
    if (change === 'profile') {
      active = false
    }
    reading.resolve({ analysis: candidate, layoutDrift: false, pages: 2 })
    expect(await review).toEqual({ ...target, kind: 'invoice-review', status: 'stale' })
  }
)
