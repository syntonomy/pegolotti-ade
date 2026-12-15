import type Database from '../sqlite/sync-database'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'

export type SupplierCatalogueResume = { scanId: string; accountKey: string }
/** A reading resumes a checkpoint or starts for the collection that requested it. */
export type SupplierCatalogueStart = { resume?: SupplierCatalogueResume; runId?: string }

export function assertSupplierCatalogueResume(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  sourceVersion: number,
  resume?: SupplierCatalogueResume
): void {
  if (
    resume &&
    !db
      .prepare(`SELECT 1 FROM supplierCatalogueImports imported
        JOIN supplierAccounts account ON account.supplierId = imported.supplierId
        WHERE imported.supplierId = ? AND imported.scanId = ? AND imported.sourceVersion = ?
          AND ((imported.status = 'failed'
              AND imported.failureReason IN ('temporary-unavailable', 'rate-limited'))
            OR (imported.status IN ('running', 'paused') AND imported.failureReason = 'interrupted'))
          AND account.accountKey = ?`)
      .get(supplierId, resume.scanId, sourceVersion, resume.accountKey)
  ) {
    throw new Error('Le compte, le connecteur ou le relevé à reprendre a changé.')
  }
}
