import type { PegolottiInvoiceLocalRead } from '../../shared/pegolotti-invoice-analysis-activity'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'

export function initializeSupplierInvoiceLocalReadings(
  db: Database,
  columns: ReadonlySet<unknown>
): void {
  if (!columns.has('localReadMs')) {
    db.exec('ALTER TABLE supplierInvoiceAnalyses ADD COLUMN localReadMs INTEGER')
  }
  if (!columns.has('localReadAt')) {
    db.exec('ALTER TABLE supplierInvoiceAnalyses ADD COLUMN localReadAt TEXT')
  }
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS clearInvoiceReadTimeAfterPdfChange
    AFTER UPDATE OF pdf ON invoices WHEN OLD.pdf IS NOT NEW.pdf
    BEGIN
      UPDATE supplierInvoiceAnalyses SET localReadMs = NULL, localReadAt = NULL
      WHERE supplierId = OLD.supplierId AND invoiceId = OLD.id;
    END;
  `)
}

export function recordSupplierInvoiceLocalRead(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  invoiceId: string,
  timing: PegolottiInvoiceLocalRead
): void {
  db.prepare(`
    UPDATE supplierInvoiceAnalyses SET localReadMs = ?, localReadAt = ?
    WHERE supplierId = ? AND invoiceId = ?
  `).run(timing.durationMs, timing.completedAt, supplierId, invoiceId)
}

export function readLastSupplierInvoiceLocalRead(
  db: Database,
  supplierId: PegolottiLiveSupplierId
): PegolottiInvoiceLocalRead | undefined {
  const row = db
    .prepare(`
    SELECT analysis.localReadMs, analysis.localReadAt
    FROM supplierInvoiceAnalyses AS analysis
    JOIN invoices AS invoice ON invoice.supplierId = analysis.supplierId AND invoice.id = analysis.invoiceId
    WHERE analysis.supplierId = ? AND analysis.localReadAt IS NOT NULL AND analysis.localReadMs >= 0
    ORDER BY analysis.localReadAt DESC, invoice.rowid DESC LIMIT 1
  `)
    .get(supplierId)
  return typeof row?.localReadAt === 'string' && Number.isSafeInteger(row.localReadMs)
    ? { durationMs: Number(row.localReadMs), completedAt: row.localReadAt }
    : undefined
}
