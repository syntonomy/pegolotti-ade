import { createHash } from 'node:crypto'
import type {
  PegolottiLiveSupplierId,
  PegolottiManualInvoiceImportResult,
  PegolottiSupplier
} from '../../shared/pegolotti'

import type Database from '../sqlite/sync-database'
import { readBoundSupplierAccount } from './supplier-account-binding'

import {
  manualSupplierInvoiceId,
  type ManualSupplierInvoicePdf
} from './manual-supplier-invoice-pdfs'
export { manualSupplierInvoiceId, readManualInvoicePdfs } from './manual-supplier-invoice-pdfs'
export type { ManualSupplierInvoicePdf } from './manual-supplier-invoice-pdfs'

type ImportCounts = Pick<PegolottiManualInvoiceImportResult, 'imported' | 'duplicates'>

export function supplierManualInvoiceStorage(
  withDb: <T>(read: (db: Database) => T) => T,
  supplier: (
    id: PegolottiLiveSupplierId
  ) => Pick<PegolottiSupplier, 'invoiceImport' | 'connectorArchived'> | undefined
) {
  return {
    accountKey: (id: PegolottiLiveSupplierId) =>
      withDb((db) => readBoundSupplierAccount(db, id) ?? null),
    write(
      id: PegolottiLiveSupplierId,
      invoices: readonly ManualSupplierInvoicePdf[],
      expectedAccountKey?: string | null
    ) {
      const current = supplier(id)
      if (!current) {
        throw new Error('Fournisseur introuvable.')
      }
      if (current.connectorArchived) {
        throw new Error('Réactive le connecteur pour importer de nouvelles factures.')
      }
      if (expectedAccountKey !== undefined && current.invoiceImport !== 'manual') {
        throw new Error('L’import manuel de ce fournisseur est indisponible.')
      }
      return withDb((db) => writeManualSupplierInvoices(db, id, invoices, expectedAccountKey))
    }
  }
}

export function writeManualSupplierInvoices(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  invoices: readonly ManualSupplierInvoicePdf[],
  expectedAccountKey?: string | null
): ImportCounts {
  if (!invoices.length) {
    return { imported: 0, duplicates: 0 }
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    if (
      expectedAccountKey !== undefined &&
      (readBoundSupplierAccount(db, supplierId) ?? null) !== expectedAccountKey
    ) {
      throw new Error(
        'Le compte associé au fournisseur a changé. Vérifiez le choix puis réessayez.'
      )
    }
    const insert = db.prepare(`
      INSERT INTO invoices (id, supplierId, currency, pdf, source, fileName)
      VALUES (?, ?, 'EUR', ?, 'manual', ?)
      ON CONFLICT(id) DO NOTHING
    `)
    let imported = 0
    for (const { fileName, pdf } of invoices) {
      const hash = createHash('sha256').update(pdf).digest('hex')
      const id = manualSupplierInvoiceId(supplierId, hash)
      const changes = Number(insert.run(id, supplierId, pdf, fileName).changes)
      if (changes === 0 && expectedAccountKey !== undefined) {
        const existing = db
          .prepare('SELECT pdf FROM invoices WHERE id = ? AND supplierId = ?')
          .get(id, supplierId) as { pdf: Uint8Array } | undefined
        if (!existing?.pdf || createHash('sha256').update(existing.pdf).digest('hex') !== hash) {
          throw new Error('Le PDF enregistré ne correspond pas au document joint.')
        }
      }
      imported += changes
    }
    db.exec('COMMIT')
    return { imported, duplicates: invoices.length - imported }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
