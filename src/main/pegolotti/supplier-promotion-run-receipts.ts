import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiPromotionDailyCheck,
  PegolottiPromotionRunReceipt
} from '../../shared/pegolotti-catalogue'
import { PEGOLOTTI_LOG_CATEGORIES, type PegolottiLogCode } from '../../shared/pegolotti-logs'
import type Database from '../sqlite/sync-database'
import type { SqliteRow } from '../sqlite/sqlite-statement'
import type { SupplierFailureDiagnostic } from './supplier-failure-log'

export function initializeSupplierPromotionRunReceipts(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierPromotionRunReceipts (
      supplierId TEXT NOT NULL REFERENCES suppliers(id),
      runId TEXT NOT NULL,
      status TEXT NOT NULL, checkedAt TEXT NOT NULL, lastSuccessAt TEXT,
      coverage TEXT, count INTEGER, store TEXT,
      failureCode TEXT, httpStatus INTEGER, retryAt TEXT,
      provenance TEXT NOT NULL,
      PRIMARY KEY (supplierId, runId)
    );
    INSERT OR IGNORE INTO supplierPromotionRunReceipts
      (supplierId, runId, status, checkedAt, lastSuccessAt, coverage, count, provenance)
    SELECT supplierId, runId, status, checkedAt, lastSuccessAt,
      CASE WHEN status = 'done' THEN coverage END,
      CASE WHEN status = 'done' THEN count END, 'legacy'
    FROM supplierPromotionChecks
    WHERE runId IS NOT NULL AND checkedAt IS NOT NULL
      AND status IN ('done', 'failed', 'needs_login');
  `)
}

export function readSupplierPromotionCheck(
  row: SqliteRow | undefined
): PegolottiPromotionDailyCheck | null {
  const status = row?.status
  if (
    !row ||
    typeof row.checkedAt !== 'string' ||
    (status !== 'done' && status !== 'failed' && status !== 'needs_login')
  ) {
    return null
  }
  return {
    status,
    checkedAt: row.checkedAt,
    lastSuccessAt: typeof row.lastSuccessAt === 'string' ? row.lastSuccessAt : null,
    coverage: row.coverage === 'partial' || row.coverage === 'listed' ? row.coverage : null,
    count: typeof row.count === 'number' ? row.count : null
  }
}

export function readSupplierPromotionRunReceipt(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  runId: string
): PegolottiPromotionRunReceipt | null {
  const row = db
    .prepare(`
      SELECT status, checkedAt, lastSuccessAt, coverage, count, store, provenance,
        failureCode, httpStatus, retryAt
      FROM supplierPromotionRunReceipts WHERE supplierId = ? AND runId = ?
    `)
    .get(supplierId, runId)
  const check = readSupplierPromotionCheck(row)
  if (!check || !row || (row.provenance !== 'recorded' && row.provenance !== 'legacy')) {
    return null
  }
  const { failureCode, httpStatus, retryAt } = row
  return {
    ...check,
    supplierId,
    runId,
    provenance: row.provenance,
    store: typeof row.store === 'string' ? row.store : null,
    failure:
      typeof failureCode === 'string' && Object.hasOwn(PEGOLOTTI_LOG_CATEGORIES, failureCode)
        ? {
            code: failureCode as PegolottiLogCode,
            httpStatus: typeof httpStatus === 'number' ? httpStatus : null,
            retryAt: typeof retryAt === 'string' ? retryAt : null
          }
        : null
  }
}

export function writeSupplierPromotionRunReceipt(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  runId: string,
  check: PegolottiPromotionDailyCheck & { store?: string; diagnostic?: SupplierFailureDiagnostic }
): void {
  db.prepare(`
    INSERT INTO supplierPromotionRunReceipts
      (supplierId, runId, status, checkedAt, lastSuccessAt, coverage, count, store, provenance,
        failureCode, httpStatus, retryAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'recorded', ?, ?, ?)
  `).run(
    supplierId,
    runId,
    check.status,
    check.checkedAt,
    check.lastSuccessAt,
    check.coverage,
    check.count,
    check.store ?? null,
    check.diagnostic?.code ?? null,
    check.diagnostic?.httpStatus ?? null,
    check.diagnostic?.retryAt ?? null
  )
}
