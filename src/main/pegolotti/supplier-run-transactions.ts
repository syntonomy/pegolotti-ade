import type { PegolottiSupplierId, PegolottiSupplierRun } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import type { SupplierDocumentOperation } from './supplier-adapter'
import {
  readSupplierDocumentRecovery,
  saveSupplierDocumentRecoveryWait,
  type SupplierDocumentRecoveryWait
} from './supplier-document-recovery-state'

export function beginSupplierRun(
  db: Database,
  id: PegolottiSupplierId,
  runId: string,
  trigger: PegolottiSupplierRun['trigger'],
  firstOnly: boolean,
  recoveryOperation?: SupplierDocumentOperation,
  documentsOnly = false,
  startup = false
): number | null {
  db.exec('BEGIN IMMEDIATE')
  const resume = recoveryOperation && readSupplierDocumentRecovery(db, id, runId, recoveryOperation)
  if (resume && resume.wait?.kind === 'until' && Date.parse(resume.wait.retryAt) > Date.now()) {
    db.exec('COMMIT')
    return null
  }
  const started = db
    .prepare(`
      UPDATE suppliers SET status = 'running', error = NULL
      WHERE id = ? AND status <> 'running' AND (? = 0 OR lastSyncedAt IS NULL)
        AND (? = 1 OR NOT EXISTS (SELECT 1 FROM supplierRuns WHERE id = ?)) RETURNING revision
    `)
    .get(id, Number(firstOnly), Number(Boolean(resume)), runId)
  if (started) {
    db.prepare(`
      INSERT INTO supplierRuns (id, supplierId, trigger, status, startedAt, documentsOnly, startup)
      VALUES (?, ?, ?, 'running', ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET status = 'running', finishedAt = NULL, message = NULL,
        documentsOnly = MAX(documentsOnly, excluded.documentsOnly)
    `).run(runId, id, trigger, new Date().toISOString(), Number(documentsOnly), Number(startup))
    if (recoveryOperation && !resume) {
      db.prepare(
        'INSERT INTO supplierDocumentRecoveryState (runId, supplierId, operation) VALUES (?, ?, ?)'
      ).run(runId, id, recoveryOperation)
    }
  }
  db.exec('COMMIT')
  return started ? Number(started.revision) + 1 : null
}

export function failSupplierRun(
  db: Database,
  id: PegolottiSupplierId,
  runId: string,
  status: 'failed' | 'needs_login',
  message: string,
  nextRunAt: string | null,
  recovery?: { wait: SupplierDocumentRecoveryWait | null }
): void {
  db.exec('BEGIN IMMEDIATE')
  db.prepare(`
    UPDATE suppliers SET status = 'failed', error = ?,
      nextRunAt = CASE WHEN ? = 1 THEN nextRunAt WHEN monitoring = 1 THEN ? ELSE NULL END WHERE id = ?
  `).run(message, Number(Boolean(recovery)), nextRunAt, id)
  db.prepare(`
    UPDATE supplierRuns SET status = ?, finishedAt = ?, message = ?
    WHERE id = ? AND supplierId = ? AND status = 'running'
  `).run(status, new Date().toISOString(), message, runId, id)
  if (recovery) {
    saveSupplierDocumentRecoveryWait(db, id, runId, recovery.wait)
  }
  db.exec('COMMIT')
}

export function supplierRunTransactions(withDatabase: <T>(work: (db: Database) => T) => T) {
  const begin = (
    id: PegolottiSupplierId,
    runId: string,
    trigger: PegolottiSupplierRun['trigger'],
    firstOnly = false,
    recoveryOperation?: SupplierDocumentOperation,
    documentsOnly = false,
    startup = false
  ) =>
    withDatabase((db) =>
      beginSupplierRun(db, id, runId, trigger, firstOnly, recoveryOperation, documentsOnly, startup)
    )
  const fail = (
    id: PegolottiSupplierId,
    runId: string,
    status: 'failed' | 'needs_login',
    message: string,
    nextRunAt: string | null,
    recovery?: { wait: SupplierDocumentRecoveryWait | null }
  ) => withDatabase((db) => failSupplierRun(db, id, runId, status, message, nextRunAt, recovery))
  const documentRecovery = (
    id: PegolottiSupplierId,
    runId: string,
    operation: SupplierDocumentOperation
  ) => withDatabase((db) => readSupplierDocumentRecovery(db, id, runId, operation))
  return { begin, fail, documentRecovery }
}
