import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'

export function initializeSupplierInvoiceCorrections(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierInvoiceCorrections (
      commandId TEXT PRIMARY KEY,
      supplierId TEXT NOT NULL,
      invoiceId TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      receipt TEXT NOT NULL,
      previousAnalysis TEXT NOT NULL,
      confirmedAnalysis TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS supplierInvoiceCorrectionsByInvoice
      ON supplierInvoiceCorrections(supplierId, invoiceId);
  `)
}

export function supplierInvoiceHasConfirmedLines(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  invoiceId: string
): boolean {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM supplierInvoiceCorrections WHERE supplierId=? AND invoiceId=? LIMIT 1`
      )
      .get(supplierId, invoiceId)
  )
}
