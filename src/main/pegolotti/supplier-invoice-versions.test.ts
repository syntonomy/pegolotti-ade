import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import type { SupplierInvoice, SupplierIdentity } from './supplier-adapter'
import {
  readSupplierCollectionReferences,
  writeSupplierCollection
} from './supplier-collection-result'
import {
  initializeSupplierInvoiceAnalysisSchema,
  pendingSupplierInvoiceIds,
  readStoredSupplierInvoice,
  writeSupplierInvoiceAnalysis
} from './supplier-invoice-analysis-store'
import {
  invoiceReconstructionDigest,
  readInvoiceReconstructionProof
} from './supplier-invoice-reconstruction-proof'
import { initializeSupplierOrderSchema } from './supplier-orders'
import { beginSupplierRun } from './supplier-run-transactions'
import { initializeSupplierSchema } from './supplier-schema'
import {
  listSupplierInvoiceVersions,
  readSupplierInvoiceVersionPdf
} from './supplier-invoice-versions'

const supplier = { id: 'bullays', name: 'Bullay’s', description: '' } satisfies SupplierIdentity
const account = 'account-bound-in-this-fixture'

function fixture() {
  const db = new Database(':memory:')
  initializeSupplierSchema(db)
  initializeSupplierOrderSchema(db)
  initializeSupplierInvoiceAnalysisSchema(db, [supplier])
  db.prepare('INSERT INTO suppliers (id) VALUES (?)').run(supplier.id)
  db.prepare('INSERT INTO supplierAccounts (supplierId, accountKey) VALUES (?, ?)').run(
    supplier.id,
    account
  )
  return db
}

function invoice(id: string, label: string): SupplierInvoice {
  return {
    id,
    number: 'FAC/01',
    issuedOn: null,
    totalCents: 1900,
    currency: 'EUR',
    pdf: Buffer.from(`%PDF-1.4\n% ${label}\n%%EOF\n`)
  }
}

function collect(
  db: Database,
  runId: string,
  invoices: SupplierInvoice[],
  invoiceAccountKey: string | null
): void {
  const revision = beginSupplierRun(db, supplier.id, runId, 'manual', false)
  if (revision === null) {
    throw new Error('Le relevé de recette doit être en cours.')
  }
  writeSupplierCollection(db, {
    id: supplier.id,
    runId,
    revision,
    data: { prices: [], invoices },
    nextRunAt: '2026-11-03T06:00:00.000Z',
    invoiceAccountKey
  })
}

it('attests a newly reconstructed order only for the exact verified PDF and active supplier account', () => {
  const db = fixture()
  try {
    const pdf = invoice('bullays-exact', 'read source')
    const legacy = { ...invoice('bullays-legacy', 'older source'), number: 'FAC/02' }
    const unverified = { ...invoice('bullays-unverified', 'no account receipt'), number: 'FAC/03' }
    collect(db, 'exact', [pdf, legacy], account)
    collect(db, 'unverified', [unverified], null)
    const analysis = {
      status: 'complete',
      documentType: 'invoice',
      number: null,
      issuedOn: null,
      totalHtCents: 1900,
      totalTtcCents: 1900,
      lines: [
        {
          name: 'Farine',
          reference: 'FA-10',
          quantity: 1,
          unitPriceCents: 1900,
          totalCents: 1900,
          taxBasis: 'HT',
          page: 2
        }
      ]
    } as const
    const proof = (id: string) =>
      readInvoiceReconstructionProof(db, supplier.id, { kind: 'invoice', id })
    const write = (source: SupplierInvoice, hash?: string) =>
      writeSupplierInvoiceAnalysis(
        db,
        supplier.id,
        source.id,
        { ...analysis, lines: [...analysis.lines] },
        'invoice',
        null,
        hash
      )
    expect(() => write(pdf, '0'.repeat(64))).toThrow('Le PDF a changé')
    expect(proof(pdf.id)).toBeNull()
    for (const original of [pdf, unverified]) {
      write(original, invoiceReconstructionDigest(original.pdf))
    }
    write(legacy)
    write(legacy, invoiceReconstructionDigest(legacy.pdf))
    expect(proof(pdf.id)).toMatchObject({
      orderId: 'invoice-bullays-exact',
      invoiceId: pdf.id,
      source: 'portal',
      accountKey: account,
      pages: [2]
    })
    expect(proof(unverified.id)).toBeNull()
    expect(proof(legacy.id)).toBeNull()
    db.prepare('UPDATE supplierAccounts SET accountKey = ? WHERE supplierId = ?').run(
      'other',
      supplier.id
    )
    expect(proof(pdf.id)).toBeNull()
  } finally {
    db.close()
  }
})

it('keeps the same original PDF and gives an exact durable receipt to each new portal source', () => {
  const db = fixture()
  try {
    const original = invoice('bullays-42', 'original')
    const copy = invoice('bullays-43', 'original')
    const alternative = invoice('bullays-44', 'alternate bytes')
    const duplicateAlternative = invoice('bullays-45', 'alternate bytes')
    const changedOriginalId = invoice('bullays-42', 'alternate bytes')
    collect(db, 'first', [original], account)
    collect(
      db,
      'repeat',
      [original, copy, alternative, duplicateAlternative, changedOriginalId],
      account
    )
    collect(db, 'retry', [copy, alternative, duplicateAlternative, changedOriginalId], account)

    expect(readStoredSupplierInvoice(db, original.id, [supplier.id], supplier.id)).toEqual({
      id: original.id,
      pdf: new Uint8Array(original.pdf),
      source: 'portal'
    })
    expect(pendingSupplierInvoiceIds(db, supplier.id, 10)).toEqual(['bullays-42'])
    expect(readSupplierCollectionReferences(db, supplier).knownInvoices).toEqual(
      new Set(['bullays-42', 'bullays-43', 'bullays-44', 'bullays-45'])
    )
    const versions = db
      .prepare(`
      SELECT version.sourceId, version.originalId, version.relation, version.runId, file.pdf
      FROM supplierInvoiceVersions AS version LEFT JOIN supplierInvoiceVersionFiles AS file
        ON file.supplierId = version.supplierId AND file.accountKey = version.accountKey
        AND file.hash = version.fileHash
      ORDER BY version.sourceId, version.rowid
    `)
      .all()
    expect(versions).toEqual([
      {
        sourceId: 'bullays-42',
        originalId: 'bullays-42',
        relation: 'identical',
        runId: 'first',
        pdf: null
      },
      {
        sourceId: 'bullays-42',
        originalId: 'bullays-42',
        relation: 'different-pdf',
        runId: 'repeat',
        pdf: new Uint8Array(alternative.pdf)
      },
      {
        sourceId: 'bullays-43',
        originalId: 'bullays-42',
        relation: 'identical',
        runId: 'repeat',
        pdf: null
      },
      {
        sourceId: 'bullays-44',
        originalId: 'bullays-42',
        relation: 'different-pdf',
        runId: 'repeat',
        pdf: new Uint8Array(alternative.pdf)
      },
      {
        sourceId: 'bullays-45',
        originalId: 'bullays-42',
        relation: 'different-pdf',
        runId: 'repeat',
        pdf: new Uint8Array(alternative.pdf)
      }
    ])
    expect(db.prepare('SELECT pdf FROM supplierInvoiceVersionFiles').all()).toEqual([
      { pdf: new Uint8Array(alternative.pdf) }
    ])
    expect(db.prepare('SELECT id, invoiceCount FROM supplierRuns ORDER BY rowid').all()).toEqual([
      { id: 'first', invoiceCount: 1 },
      { id: 'repeat', invoiceCount: 0 },
      { id: 'retry', invoiceCount: 0 }
    ])

    const page = listSupplierInvoiceVersions(db, supplier.id, original.id)
    expect(page).toEqual({
      items: [
        {
          id: expect.stringMatching(/^version-[a-f0-9]{64}$/),
          number: 'FAC/01',
          issuedOn: null,
          observedAt: expect.any(String),
          totalCents: 1900,
          currency: 'EUR'
        }
      ],
      nextBefore: null
    })
    const version = page.items[0]!
    expect(readSupplierInvoiceVersionPdf(db, supplier.id, original.id, version.id)).toEqual(
      new Uint8Array(alternative.pdf)
    )
    expect(() =>
      readSupplierInvoiceVersionPdf(db, supplier.id, 'other-document', version.id)
    ).toThrow('Cette version du PDF est indisponible pour cette facture.')
    expect(() => readSupplierInvoiceVersionPdf(db, 'metro', original.id, version.id)).toThrow(
      'Cette version du PDF est indisponible pour cette facture.'
    )
    db.prepare('UPDATE supplierAccounts SET accountKey = ? WHERE supplierId = ?').run(
      'nouveau-compte',
      supplier.id
    )
    expect(listSupplierInvoiceVersions(db, supplier.id, original.id)).toEqual({
      items: [],
      nextBefore: null
    })
    expect(() => readSupplierInvoiceVersionPdf(db, supplier.id, original.id, version.id)).toThrow(
      'Cette version du PDF est indisponible pour cette facture.'
    )
  } finally {
    db.close()
  }
})

it('retains an unverified capture and rolls back a different PDF when its collection cannot commit', () => {
  const db = fixture()
  try {
    const original = invoice('bullays-42', 'original')
    collect(db, 'first', [original], account)
    collect(db, 'unverified', [invoice('bullays-43', 'original')], null)
    expect(readSupplierCollectionReferences(db, supplier).knownInvoices).toEqual(
      new Set(['bullays-42'])
    )
    expect(() =>
      collect(db, 'foreign', [invoice('bullays-44', 'foreign')], 'other-account')
    ).toThrow('Le compte du fournisseur a changé')
    db.exec(`
      UPDATE suppliers SET status = 'done' WHERE id = 'bullays';
      CREATE TRIGGER unwind_fixture_run BEFORE UPDATE ON supplierRuns WHEN NEW.id = 'unwound'
      BEGIN SELECT RAISE(ABORT, 'interrupted collection fixture'); END;
    `)
    expect(() =>
      collect(db, 'unwound', [invoice('bullays-45', 'a different PDF')], account)
    ).toThrow('interrupted collection fixture')
    expect(db.prepare('SELECT sourceId, relation FROM supplierInvoiceVersions').all()).toEqual([
      { sourceId: 'bullays-42', relation: 'identical' },
      { sourceId: 'bullays-43', relation: 'unverified' }
    ])
    expect(db.prepare('SELECT pdf FROM supplierInvoiceVersionFiles').all()).toEqual([
      { pdf: new Uint8Array(original.pdf) }
    ])
    expect(listSupplierInvoiceVersions(db, supplier.id, original.id)).toEqual({
      items: [],
      nextBefore: null
    })
  } finally {
    db.close()
  }
})

it('keeps the next page for the same document when a new alternative arrives', () => {
  const db = fixture()
  try {
    const original = invoice('bullays-42', 'original')
    collect(db, 'first', [original], account)
    for (const number of [23, 22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11]) {
      collect(
        db,
        `revised-${number}`,
        [{ ...invoice(original.id, `version-${number}`), totalCents: number * 100 }],
        account
      )
    }
    const first = listSupplierInvoiceVersions(db, supplier.id, original.id)
    expect(first.items.map(({ totalCents }) => totalCents)).toEqual([
      1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900, 2000, 2100, 2200
    ])
    collect(
      db,
      'newest-while-reading',
      [{ ...invoice(original.id, 'arrived later'), totalCents: 600 }],
      account
    )
    const older = listSupplierInvoiceVersions(db, supplier.id, original.id, first.nextBefore!)
    expect(older.items.map(({ totalCents }) => totalCents)).toEqual([2300])
    expect(older.nextBefore).toBeNull()
  } finally {
    db.close()
  }
})
