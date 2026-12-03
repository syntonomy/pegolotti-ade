import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { PegolottiService } from './index'
import { readManualInvoicePdfs, writeManualSupplierInvoices } from './manual-supplier-invoices'
import type { SupplierAdapter } from './supplier-adapter'

it('imports local PDFs without inventing a number or merging their provenance into a portal invoice', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-manual-invoices-'))
  try {
    const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n')
    const adapter: SupplierAdapter = {
      id: 'bullays',
      name: 'Bullay’s',
      description: ''
    }
    const halal: SupplierAdapter = {
      ...adapter,
      id: 'halal-food-service',
      name: 'Halal Food Service'
    }
    const legacy = new Database(join(root, 'suppliers.sqlite3'))
    try {
      legacy.exec(`
        CREATE TABLE suppliers (
          id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT -1,
          status TEXT NOT NULL DEFAULT 'idle', error TEXT, lastSyncedAt TEXT, nextRunAt TEXT,
          monitoring INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE prices (
          supplierId TEXT NOT NULL REFERENCES suppliers(id), reference TEXT NOT NULL,
          name TEXT NOT NULL, unit TEXT NOT NULL, amountCents INTEGER NOT NULL,
          previousAmountCents INTEGER, observedAt TEXT NOT NULL,
          taxBasis TEXT, sourceUrl TEXT, variant TEXT, packaging TEXT,
          promotion TEXT CHECK (promotion IN ('active', 'inactive')), category TEXT,
          PRIMARY KEY (supplierId, reference)
        );
        CREATE TABLE priceObservations (
          supplierId TEXT NOT NULL REFERENCES suppliers(id), reference TEXT NOT NULL,
          revision INTEGER NOT NULL, name TEXT NOT NULL, unit TEXT NOT NULL,
          amountCents INTEGER NOT NULL, currency TEXT NOT NULL, observedAt TEXT NOT NULL,
          taxBasis TEXT, sourceUrl TEXT, variant TEXT, packaging TEXT,
          promotion TEXT CHECK (promotion IN ('active', 'inactive')), category TEXT,
          PRIMARY KEY (supplierId, reference, revision)
        );
        CREATE TABLE invoices (
          id TEXT PRIMARY KEY, supplierId TEXT NOT NULL REFERENCES suppliers(id),
          number TEXT NOT NULL, issuedOn TEXT, totalCents INTEGER,
          currency TEXT NOT NULL, pdf BLOB NOT NULL, UNIQUE (supplierId, number)
        );
        INSERT INTO suppliers (id) VALUES ('bullays');
        PRAGMA user_version = 2;
      `)
      legacy
        .prepare(`
        INSERT INTO invoices VALUES ('bullays-73', 'bullays', 'P-73', '2026-09-21', 2949, 'EUR', ?)
      `)
        .run(pdf)
    } finally {
      legacy.close()
    }
    const upgraded = new PegolottiService(root, [adapter, halal])
    const first = join(root, 'Reçu.PDF')
    const copy = join(root, 'Copie.pdf')
    const invalid = join(root, 'Fichier.pdf')
    await Promise.all([
      writeFile(first, pdf),
      writeFile(copy, pdf),
      writeFile(invalid, '%PDF-1.7\nDocument incomplet')
    ])
    const selected = await readManualInvoicePdfs([first, copy, invalid], () => {})
    expect(selected.rejected).toBe(1)
    expect(await upgraded.importManualInvoices('bullays', selected.invoices)).toEqual({
      imported: 1,
      duplicates: 1
    })
    expect(await upgraded.importManualInvoices('halal-food-service', selected.invoices)).toEqual({
      imported: 1,
      duplicates: 1
    })
    const reopened = new PegolottiService(root, [adapter, halal])
    const { invoices } = await reopened.snapshot()
    expect(invoices).toHaveLength(3)
    expect(invoices[0]).toMatchObject({ number: 'P-73', supplierId: 'bullays', totalCents: 2949 })
    const manual = invoices.find((row) => row.source === 'manual' && row.supplierId === 'bullays')!
    expect(manual).toMatchObject({
      number: null,
      fileName: 'Reçu.pdf',
      totalCents: null,
      issuedOn: null
    })
    expect(await readFile(await reopened.invoicePath(manual.id))).toEqual(pdf)
    expect(
      (await reopened.supplierMobileOverview('bullays', { priceOffset: 0, invoiceOffset: 0 }))
        .invoices
    ).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: manual.id, number: 'Reçu.pdf' })])
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('confirms the account and exact document in the manual invoice transaction on replay', () => {
  const db = new Database(':memory:')
  try {
    db.exec(`
      CREATE TABLE supplierAccounts (supplierId TEXT PRIMARY KEY, accountKey TEXT NOT NULL);
      CREATE TABLE invoices (
        id TEXT PRIMARY KEY, supplierId TEXT NOT NULL, currency TEXT, pdf BLOB, source TEXT, fileName TEXT
      );
      INSERT INTO supplierAccounts VALUES ('halal-food-service', 'compte-fixture');
    `)
    const supplierId = 'halal-food-service'
    const invoice = { fileName: 'document.pdf', pdf: Buffer.from('facture jointe fixture') }
    expect(() => writeManualSupplierInvoices(db, supplierId, [invoice], null)).toThrow('a changé')
    expect(db.prepare('SELECT id FROM invoices').get()).toBeUndefined()
    expect(writeManualSupplierInvoices(db, supplierId, [invoice], 'compte-fixture')).toEqual({
      imported: 1,
      duplicates: 0
    })
    expect(writeManualSupplierInvoices(db, supplierId, [invoice], 'compte-fixture')).toEqual({
      imported: 0,
      duplicates: 1
    })
    db.prepare('UPDATE invoices SET pdf = ?').run(Buffer.from('autre original'))
    expect(() => writeManualSupplierInvoices(db, supplierId, [invoice], 'compte-fixture')).toThrow(
      'ne correspond pas au document joint'
    )
    expect(db.prepare('SELECT fileName FROM invoices').all()).toEqual([
      { fileName: 'document.pdf' }
    ])
  } finally {
    db.close()
  }
})
