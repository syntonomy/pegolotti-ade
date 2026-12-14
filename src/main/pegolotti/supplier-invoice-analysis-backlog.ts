import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiInvoiceAnalysisBacklog,
  PegolottiInvoiceAnalysisFailureStage
} from '../../shared/pegolotti-invoice-analysis-activity'
import type Database from '../sqlite/sync-database'
import { invoiceReconstructionDigest } from './supplier-invoice-reconstruction-proof'

import { invoiceParserVersion } from './supplier-invoice-parser-profile'
export { invoiceParserVersion, invoiceParserProfile } from './supplier-invoice-parser-profile'

const eligible = `
  SELECT invoice.id, invoice.rowid AS position, analysis.invoiceId IS NOT NULL AS reprocessing
  FROM invoices AS invoice
  LEFT JOIN supplierInvoiceAnalyses AS analysis
    ON analysis.supplierId = invoice.supplierId AND analysis.invoiceId = invoice.id
  WHERE invoice.supplierId = ? AND NOT EXISTS (
    SELECT 1 FROM supplierInvoiceCorrections AS correction
    WHERE correction.supplierId = invoice.supplierId AND correction.invoiceId = invoice.id
  ) AND (
    analysis.invoiceId IS NULL OR (analysis.status <> 'complete' AND analysis.parserVersion < ${invoiceParserVersion})
    OR (? IS NOT NULL AND analysis.parserProfile IS NOT ? AND (
      analysis.status <> 'complete' OR analysis.parserProfile LIKE '%"layout":"layout:%'
    ))
  )`

export function initializeSupplierInvoiceAnalysisBacklog(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierInvoiceAnalysisFailures (
      supplierId TEXT NOT NULL REFERENCES suppliers(id),
      invoiceId TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      parserVersion INTEGER NOT NULL,
      parserProfile TEXT,
      stage TEXT NOT NULL CHECK (stage IN ('document', 'reader', 'publication')),
      failedAt TEXT NOT NULL,
      PRIMARY KEY(supplierId, invoiceId)
    );
    CREATE TRIGGER IF NOT EXISTS clearSupplierInvoiceAnalysisFailureOnOriginalChange
    AFTER UPDATE OF pdf ON invoices WHEN OLD.pdf IS NOT NEW.pdf
    BEGIN
      DELETE FROM supplierInvoiceAnalysisFailures WHERE supplierId = OLD.supplierId AND invoiceId = OLD.id;
    END;
  `)
}

export function pendingSupplierInvoiceIds(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  limit: number,
  parserProfile: string | null = null
): string[] {
  return db
    .prepare(`${eligible} ORDER BY invoice.rowid LIMIT ?`)
    .all(supplierId, parserProfile, parserProfile, limit)
    .map(({ id }) => String(id))
}

export type SupplierInvoiceAnalysisFailure = {
  invoiceId: string
  parserProfile: string | null
  stage: PegolottiInvoiceAnalysisFailureStage
  failedAt: string
  sourceHash?: string
}

export function parkSupplierInvoiceAnalysis(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  { invoiceId, parserProfile, stage, failedAt, sourceHash }: SupplierInvoiceAnalysisFailure
): boolean {
  let original: Uint8Array | null = null
  if (sourceHash) {
    const pdf = db
      .prepare('SELECT pdf FROM invoices WHERE supplierId = ? AND id = ?')
      .get(supplierId, invoiceId)?.pdf
    if (!(pdf instanceof Uint8Array) || invoiceReconstructionDigest(pdf) !== sourceHash) {
      return false
    }
    original = pdf
  }
  const result = db
    .prepare(`
    INSERT INTO supplierInvoiceAnalysisFailures
      (supplierId, invoiceId, parserVersion, parserProfile, stage, failedAt)
    SELECT ?, id, ?, ?, ?, ? FROM (${eligible}) WHERE id = ?
      AND (? IS NULL OR EXISTS (
        SELECT 1 FROM invoices WHERE id = ? AND supplierId = ? AND pdf = ?
      ))
    ON CONFLICT(supplierId, invoiceId) DO UPDATE SET
      parserVersion = excluded.parserVersion, parserProfile = excluded.parserProfile,
      stage = excluded.stage, failedAt = excluded.failedAt
  `)
    .run(
      supplierId,
      invoiceParserVersion,
      parserProfile,
      stage,
      failedAt,
      supplierId,
      parserProfile,
      parserProfile,
      invoiceId,
      original,
      invoiceId,
      supplierId,
      original
    )
  return Number(result.changes) > 0
}

export function readSupplierInvoiceAnalysisBacklog(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  parserProfile: string | null
): PegolottiInvoiceAnalysisBacklog | undefined {
  const row = db
    .prepare(`
    WITH work AS (
      SELECT eligible.reprocessing, failure.stage, failure.failedAt, eligible.position
      FROM (${eligible}) AS eligible
      LEFT JOIN supplierInvoiceAnalysisFailures AS failure
        ON failure.supplierId = ? AND failure.invoiceId = eligible.id
        AND failure.parserVersion = ? AND failure.parserProfile IS ?
    )
    SELECT count(*) FILTER (WHERE stage IS NULL AND NOT reprocessing) AS waiting,
      count(*) FILTER (WHERE stage IS NULL AND reprocessing) AS reprocessing,
      count(stage) AS parked,
      (SELECT stage FROM work WHERE stage IS NOT NULL ORDER BY failedAt DESC, position DESC LIMIT 1) AS stage,
      max(failedAt) AS failedAt
    FROM work
  `)
    .get(supplierId, parserProfile, parserProfile, supplierId, invoiceParserVersion, parserProfile)
  const waiting = Number(row?.waiting ?? 0)
  const reprocessing = Number(row?.reprocessing ?? 0)
  const parked = Number(row?.parked ?? 0)
  if (!waiting && !reprocessing && !parked) {
    return undefined
  }
  const stage = row?.stage
  return {
    waiting,
    reprocessing,
    parked,
    ...(typeof row?.failedAt === 'string' &&
      (stage === 'document' || stage === 'reader' || stage === 'publication') && {
        lastFailure: { stage, failedAt: row.failedAt }
      })
  }
}
