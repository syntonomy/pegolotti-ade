import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { initializeSupplierInvoiceAnalysisSchema } from './supplier-invoice-analysis-store'
import { readSupplierInvoiceDocumentaryNet } from './supplier-invoice-documentary-net'
import {
  confirmSupplierInvoiceRelation,
  previewSupplierInvoiceRelation
} from './supplier-invoice-relations'
import { initializeSupplierOrderSchema } from './supplier-orders'
import { initializeSupplierSchema } from './supplier-schema'

it('only nets a currently attached credit and marks an unresolved successor as incomplete', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    initializeSupplierOrderSchema(db)
    initializeSupplierInvoiceAnalysisSchema(db, [])
    db.exec("INSERT INTO suppliers (id) VALUES ('metro'), ('bullays')")
    for (const [id, documentType, totalHtCents] of [
      ['reference', 'invoice', 60000],
      ['corrected', 'invoice', 55000],
      ['credit', 'credit-note', -10000]
    ] as const) {
      db.prepare(`INSERT INTO invoices (supplierId,id,currency,pdf,source,fileName)
        VALUES ('metro',?,'EUR',?,'manual',?)`).run(id, Buffer.from(id), `${id}.pdf`)
      db.prepare(`INSERT INTO supplierInvoiceAnalyses (supplierId,invoiceId,status,result)
        VALUES ('metro',?,'complete',?)`).run(id, JSON.stringify({ documentType, totalHtCents }))
    }
    function attach(
      commandId: string,
      kind: 'credit' | 'replacement',
      invoiceId: string,
      targetId: string
    ) {
      const proof = previewSupplierInvoiceRelation(db, {
        supplierId: 'metro',
        kind,
        invoiceId,
        targetId,
        action: 'attach'
      })
      confirmSupplierInvoiceRelation(db, {
        ...proof,
        commandId,
        supplierId: 'metro',
        kind,
        action: 'attach',
        evidence: 'Références des deux documents vérifiées.'
      })
    }

    expect(readSupplierInvoiceDocumentaryNet(db, 'metro', 'credit').totals[0]).toMatchObject({
      netDocumentaryHtCents: null,
      unknownDocumentIds: ['credit']
    })
    attach('00000000-0000-4000-a000-000000000001', 'credit', 'credit', 'reference')
    expect(readSupplierInvoiceDocumentaryNet(db, 'metro', 'reference')).toEqual({
      documentCount: 2,
      totals: [
        {
          currency: 'EUR',
          purchaseHtCents: 60000,
          creditHtCents: 10000,
          knownNetHtCents: 50000,
          netDocumentaryHtCents: 50000,
          unknownDocumentIds: []
        }
      ]
    })

    attach('00000000-0000-4000-a000-000000000002', 'replacement', 'corrected', 'reference')
    expect(readSupplierInvoiceDocumentaryNet(db, 'metro', 'corrected')).toEqual({
      documentCount: 3,
      totals: [
        {
          currency: 'EUR',
          purchaseHtCents: 55000,
          creditHtCents: 0,
          knownNetHtCents: 55000,
          netDocumentaryHtCents: null,
          unknownDocumentIds: ['credit']
        }
      ]
    })

    attach('00000000-0000-4000-a000-000000000003', 'credit', 'credit', 'corrected')
    expect(readSupplierInvoiceDocumentaryNet(db, 'metro', 'reference').totals[0]).toMatchObject({
      purchaseHtCents: 55000,
      creditHtCents: 10000,
      netDocumentaryHtCents: 45000
    })
    expect(() => readSupplierInvoiceDocumentaryNet(db, 'bullays', 'corrected')).toThrow(
      'indisponible'
    )
  } finally {
    db.close()
  }
})
