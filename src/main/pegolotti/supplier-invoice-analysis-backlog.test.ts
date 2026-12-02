import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { pendingSupplierInvoiceIds } from './supplier-invoice-analysis-backlog'

it('locally reopens only prior METRO analyses with reversed weight and price evidence', () => {
  const db = new Database(':memory:')
  try {
    db.exec(`
      CREATE TABLE invoices (id TEXT PRIMARY KEY, supplierId TEXT, source TEXT);
      CREATE TABLE supplierInvoiceAnalyses (
        supplierId TEXT, invoiceId TEXT, parserVersion INTEGER, parserProfile TEXT, status TEXT, result TEXT
      );
      CREATE TABLE supplierInvoiceCorrections (supplierId TEXT, invoiceId TEXT);
    `)
    const reversed = {
      quantity: 1,
      printedPackQuantity: '20,330',
      unitPriceCents: 105,
      totalCents: 2135
    }
    const addInvoice = (id: string, version: number, line: unknown) => {
      db.prepare("INSERT INTO invoices VALUES (?,'metro','portal')").run(id)
      db.prepare("INSERT INTO supplierInvoiceAnalyses VALUES ('metro',?,?,NULL,'complete',?)").run(
        id,
        version,
        JSON.stringify({ lines: [line] })
      )
    }
    addInvoice('needs-reread', 6, reversed)
    addInvoice('already-reread', 7, reversed)
    addInvoice('reviewed', 6, reversed)
    addInvoice('ordinary-pack', 6, { ...reversed, printedPackQuantity: '20' })
    addInvoice('ordinary-valid-price', 6, {
      ...reversed,
      printedPackQuantity: '1,000',
      totalCents: 105
    })
    db.exec("INSERT INTO supplierInvoiceCorrections VALUES ('metro','reviewed')")
    expect(pendingSupplierInvoiceIds(db, 'metro', 20)).toEqual(['needs-reread'])
  } finally {
    db.close()
  }
})
