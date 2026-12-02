import { createHash } from 'node:crypto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { PegolottiInvoiceAnalysis } from '../../shared/pegolotti'
import type { PegolottiInvoiceCorrection } from '../../shared/pegolotti-invoice-correction'
import Database from '../sqlite/sync-database'
import { readSupplierDocumentPriceMovement } from './supplier-document-prices'
import {
  initializeSupplierInvoiceAnalysisSchema,
  pendingSupplierInvoiceIds,
  readSupplierInvoiceAnalysisReference,
  writeSupplierInvoiceAnalysis
} from './supplier-invoice-analysis-store'
import { supplierInvoiceHasConfirmedLines } from './supplier-invoice-correction-journal'
import {
  commitSupplierInvoiceCorrection,
  supplierInvoiceCorrectionCandidateHash
} from './supplier-invoice-correction'
import { initializeSupplierOrderSchema } from './supplier-orders'
import { initializeSupplierSchema } from './supplier-schema'

const source = { supplierId: 'metro', invoiceId: 'invoice-p07' } as const
const recorded: PegolottiInvoiceAnalysis = {
  status: 'partial',
  documentType: 'invoice',
  number: 'F-07',
  issuedOn: '2026-11-08',
  totalHtCents: null,
  totalTtcCents: 3720,
  lines: [
    {
      page: 1,
      name: 'Tomates',
      reference: '111',
      quantity: 2,
      unitPriceCents: 370,
      totalCents: 740,
      taxBasis: 'HT'
    },
    {
      page: 2,
      name: 'Farine',
      reference: null,
      quantity: null,
      unitPriceCents: null,
      totalCents: 1820,
      taxBasis: 'HT'
    }
  ]
}
const candidate = {
  analysis: {
    ...recorded,
    status: 'complete',
    totalTtcCents: 4500,
    lines: [
      {
        page: 1,
        name: 'Tomates anciennes',
        reference: '111',
        quantity: 2,
        unitPriceCents: 370,
        totalCents: 740,
        taxBasis: 'HT'
      },
      {
        page: 2,
        name: 'Farine',
        reference: 'F-200',
        quantity: 2,
        unitPriceCents: 910,
        totalCents: 1820,
        taxBasis: 'HT'
      },
      {
        page: 2,
        name: 'Sel',
        reference: 'S-67',
        quantity: 2,
        unitPriceCents: 250,
        totalCents: 500,
        taxBasis: 'HT'
      }
    ]
  } satisfies PegolottiInvoiceAnalysis,
  pages: 2,
  parserVersion: 5,
  parserProfile: null
}

let db: Database
beforeEach(() => {
  db = new Database(':memory:')
  initializeSupplierSchema(db)
  initializeSupplierOrderSchema(db)
  initializeSupplierInvoiceAnalysisSchema(db, [])
  db.exec("INSERT INTO suppliers(id) VALUES ('metro')")
  db.exec(`INSERT INTO invoices(id,supplierId,number,issuedOn,totalCents,currency,pdf)
    VALUES ('invoice-p07','metro','F-07','2026-11-08',3720,'EUR',X'010203')`)
  writeSupplierInvoiceAnalysis(db, source.supplierId, source.invoiceId, recorded, 'invoice')
})
afterEach(() => db.close())

function confirmation(): PegolottiInvoiceCorrection {
  const analysis = readSupplierInvoiceAnalysisReference(db, source.supplierId, source.invoiceId)
  return {
    ...source,
    confirmed: true,
    commandId: '2d76b784-7636-4494-902c-bac250a87cbb',
    sourceHash: '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81',
    baselineHash: createHash('sha256').update(JSON.stringify(analysis)).digest('hex'),
    candidateHash: supplierInvoiceCorrectionCandidateHash(candidate),
    lines: [
      { candidateLine: 2, replacesLine: 2 },
      { candidateLine: 3, replacesLine: null }
    ]
  }
}

function snapshot() {
  return {
    analysis: db.prepare('SELECT * FROM supplierInvoiceAnalyses').all(),
    orders: db.prepare('SELECT * FROM supplierOrders').all(),
    history: db.prepare('SELECT * FROM supplierInvoiceCorrections').all()
  }
}

it('keeps unselected rows and metadata, stores the exact decision and replays without writing', () => {
  db.exec(`INSERT INTO invoices(id,supplierId,number,issuedOn,totalCents,currency,pdf)
    VALUES ('invoice-p06','metro','F-06','2026-11-01',1680,'EUR',X'010204')`)
  writeSupplierInvoiceAnalysis(db, 'metro', 'invoice-p06', {
    status: 'complete',
    documentType: 'invoice',
    number: 'F-06',
    issuedOn: '2026-11-01',
    totalHtCents: 1680,
    totalTtcCents: null,
    lines: [
      {
        page: 1,
        name: 'Farine',
        reference: 'F-200',
        quantity: 2,
        unitPriceCents: 840,
        totalCents: 1680,
        taxBasis: 'HT'
      }
    ]
  })
  const query = { ...source, documentId: source.invoiceId, source: 'invoice', line: 2 } as const
  const today = new Date('2026-11-09T12:00:00Z')
  expect(readSupplierDocumentPriceMovement(db, query, today)).toBeNull()
  const command = confirmation()
  const receipt = commitSupplierInvoiceCorrection(db, command, candidate, 'invoice')
  expect(receipt).toMatchObject({
    invoiceId: 'invoice-p07',
    supplierId: 'metro',
    lines: [
      { candidateLine: 2, savedLine: 2 },
      { candidateLine: 3, savedLine: 3 }
    ]
  })
  const published = snapshot()
  expect(
    JSON.parse(
      String(published.analysis.find(({ invoiceId }) => invoiceId === source.invoiceId)?.result)
    )
  ).toMatchObject({
    status: 'partial',
    totalTtcCents: 3720,
    lines: [
      { name: 'Tomates', reference: '111' },
      { reference: 'F-200', quantity: 2 },
      { name: 'Sel', quantity: 2 }
    ]
  })
  expect(published.history).toHaveLength(1)
  expect(published.orders).toMatchObject([{ id: 'invoice-invoice-p07', totalCents: 3720 }])
  expect(JSON.parse(String(published.orders[0]?.linesJson))).toMatchObject([
    { name: 'Tomates', reference: '111' },
    { reference: 'F-200', quantity: 2 },
    { name: 'Sel', quantity: 2 }
  ])
  expect(readSupplierDocumentPriceMovement(db, query, today)).toMatchObject({
    name: 'Farine',
    amountCents: 910,
    previousAmountCents: 840,
    document: { id: 'invoice-p07', page: 2 },
    previousDocument: { id: 'invoice-p06', page: 1 }
  })
  expect(supplierInvoiceHasConfirmedLines(db, 'metro', 'invoice-p07')).toBe(true)
  expect(commitSupplierInvoiceCorrection(db, command, candidate, 'invoice')).toEqual(receipt)
  writeSupplierInvoiceAnalysis(
    db,
    'metro',
    'invoice-p07',
    candidate.analysis,
    'invoice',
    'another-profile'
  )
  expect(pendingSupplierInvoiceIds(db, 'metro', 10, 'another-profile')).toEqual([])
  expect(() =>
    commitSupplierInvoiceCorrection(
      db,
      { ...command, lines: [{ candidateLine: 1, replacesLine: 1 }] },
      candidate,
      'invoice'
    )
  ).toThrow('autre relecture')
  expect(snapshot()).toEqual(published)
})

it.each(['pdf', 'candidate', 'baseline'] as const)(
  'rejects a stale %s before writing',
  (sourceChanged) => {
    const command = confirmation()
    const before = snapshot()
    const altered = {
      ...command,
      [{ pdf: 'sourceHash', candidate: 'candidateHash', baseline: 'baselineHash' }[sourceChanged]]:
        '9'.repeat(64)
    }
    expect(() => commitSupplierInvoiceCorrection(db, altered, candidate, 'invoice')).toThrow(
      'a changé'
    )
    expect(snapshot()).toEqual(before)
  }
)

it('rolls back both the corrected analysis and confirmation if the reconstruction fails', () => {
  const before = snapshot()
  db.exec(`CREATE TRIGGER rejectReconstruction BEFORE UPDATE ON supplierOrders
    WHEN NEW.id='invoice-invoice-p07' BEGIN SELECT RAISE(ABORT, 'reconstruction refusée'); END;`)
  expect(() => commitSupplierInvoiceCorrection(db, confirmation(), candidate, 'invoice')).toThrow(
    'reconstruction refusée'
  )
  expect(snapshot()).toEqual(before)
  expect(supplierInvoiceHasConfirmedLines(db, 'metro', 'invoice-p07')).toBe(false)
})
