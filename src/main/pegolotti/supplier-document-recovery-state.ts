import type { PegolottiSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import type { SupplierDocumentOperation } from './supplier-adapter'
import type { SupplierFailureDiagnostic } from './supplier-failure-log'

export type SupplierDocumentRecoveryWait = { kind: 'login' } | { kind: 'until'; retryAt: string }

export function initializeSupplierDocumentRecoveryState(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS supplierDocumentRecoveryState (
    runId TEXT PRIMARY KEY REFERENCES supplierRuns(id) ON DELETE CASCADE,
    supplierId TEXT NOT NULL REFERENCES suppliers(id),
    operation TEXT NOT NULL CHECK(operation IN ('invoice-list', 'orders')),
    waitingForLogin INTEGER NOT NULL DEFAULT 0 CHECK(waitingForLogin IN (0, 1)),
    retryAt TEXT
  )`)
}

export function readSupplierDocumentRecovery(
  db: Database,
  supplierId: PegolottiSupplierId,
  runId: string,
  operation: SupplierDocumentOperation
): { wait: SupplierDocumentRecoveryWait | null } | null {
  const saved = db
    .prepare(`SELECT waitingForLogin, retryAt FROM supplierDocumentRecoveryState
    WHERE supplierId = ? AND runId = ? AND operation = ?`)
    .get(supplierId, runId, operation)
  if (!saved) {
    return null
  }
  return {
    wait:
      saved.waitingForLogin === 1
        ? { kind: 'login' }
        : typeof saved.retryAt === 'string'
          ? { kind: 'until', retryAt: saved.retryAt }
          : null
  }
}

export function saveSupplierDocumentRecoveryWait(
  db: Database,
  supplierId: PegolottiSupplierId,
  runId: string,
  wait: SupplierDocumentRecoveryWait | null
): void {
  if (wait) {
    db.prepare(`UPDATE supplierDocumentRecoveryState SET waitingForLogin = ?, retryAt = ?
      WHERE supplierId = ? AND runId = ?`).run(
      Number(wait.kind === 'login'),
      wait.kind === 'until' ? wait.retryAt : null,
      supplierId,
      runId
    )
  } else {
    db.prepare('DELETE FROM supplierDocumentRecoveryState WHERE supplierId = ? AND runId = ?').run(
      supplierId,
      runId
    )
  }
}

export function supplierDocumentRecoveryWait(
  { code, retryAt }: SupplierFailureDiagnostic,
  now = Date.now()
): SupplierDocumentRecoveryWait | null {
  if (code === 'login-required' || code === 'portal-access-denied') {
    return { kind: 'login' }
  }
  if (
    code === 'temporary-unavailable' ||
    code === 'pagination-inconsistent' ||
    code === 'download-deferred'
  ) {
    return {
      kind: 'until',
      retryAt:
        retryAt && Date.parse(retryAt) > now ? retryAt : new Date(now + 5 * 60_000).toISOString()
    }
  }
  return null
}
