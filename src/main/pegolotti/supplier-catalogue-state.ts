import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueState } from '../../shared/pegolotti-catalogue'
import type Database from '../sqlite/sync-database'
import type { SupplierCataloguePage } from './supplier-adapter'

import { initializeSupplierCatalogueGtins } from './supplier-catalogue-gtins'
import { initializeSupplierCatalogueIdentity } from './supplier-catalogue-identity'
import { initializeSupplierCatalogueSourceStatus } from './supplier-catalogue-source-status'
import { initializeSupplierStockHistory } from './supplier-stock-history'
import { countCataloguePage } from './supplier-catalogue-progress-counts'
import { supplierCatalogueImportStatus } from './supplier-catalogue-view'

export function initializeSupplierCatalogueProducts(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierCatalogueImports (
      supplierId TEXT PRIMARY KEY REFERENCES suppliers(id),
      scanId TEXT NOT NULL, cursor TEXT, incomplete INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL, error TEXT, updatedAt TEXT NOT NULL, partialReason TEXT,
      stockChecked INTEGER NOT NULL DEFAULT 0, progressUnit TEXT, missingCount INTEGER,
      failureReason TEXT, retryAt TEXT
    );
    CREATE TABLE IF NOT EXISTS supplierCatalogueProducts (
      supplierId TEXT NOT NULL REFERENCES suppliers(id),
      id TEXT NOT NULL, scanId TEXT NOT NULL, label TEXT NOT NULL, keywords TEXT NOT NULL, document TEXT NOT NULL,
      PRIMARY KEY (supplierId, id)
    );
    CREATE INDEX IF NOT EXISTS supplierCatalogueByName ON supplierCatalogueProducts(supplierId, label, id);
    CREATE INDEX IF NOT EXISTS supplierCatalogueByScan ON supplierCatalogueProducts(supplierId, scanId);
    CREATE TABLE IF NOT EXISTS supplierCatalogueInspectedVariants (
      supplierId TEXT NOT NULL REFERENCES suppliers(id), variantId TEXT NOT NULL,
      incomplete INTEGER NOT NULL, PRIMARY KEY (supplierId, variantId)
    );
  `)
  const imports = db.prepare('PRAGMA table_info(supplierCatalogueImports)').all()
  if (!imports.some(({ name }) => name === 'partialReason')) {
    db.exec('ALTER TABLE supplierCatalogueImports ADD COLUMN partialReason TEXT')
  }
  if (!imports.some(({ name }) => name === 'stockChecked')) {
    db.exec(
      'ALTER TABLE supplierCatalogueImports ADD COLUMN stockChecked INTEGER NOT NULL DEFAULT 0'
    )
  }
  for (const [name, type] of [
    ['progressUnit', 'TEXT'],
    ['missingCount', 'INTEGER'],
    ['failureReason', 'TEXT'],
    ['retryAt', 'TEXT'],
    ['completedAt', 'TEXT'],
    ['runId', 'TEXT'],
    // Automatic resumes of a reading interrupted without progress since, so one that keeps dying stops.
    ['interruptedResumes', 'INTEGER NOT NULL DEFAULT 0']
  ]) {
    if (!imports.some((column) => column.name === name)) {
      db.exec(`ALTER TABLE supplierCatalogueImports ADD COLUMN ${name} ${type}`)
      if (name === 'completedAt') {
        db.exec(`
          UPDATE supplierCatalogueImports SET completedAt = updatedAt
          WHERE status IN ('complete', 'partial')
        `)
      }
    }
  }
  initializeSupplierCatalogueGtins(db)
  initializeSupplierCatalogueIdentity(db)
  initializeSupplierCatalogueSourceStatus(db)
  initializeSupplierStockHistory(db)
}

export function readCatalogueImportProgress(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  sourceVersion: number
) {
  const current = db
    .prepare(`
    SELECT scanId, status, error, updatedAt, sourceVersion, batches, inspectedCount, expectedCount,
      partialReason, progressUnit, missingCount, failureReason, retryAt,
      (SELECT COUNT(*) FROM supplierCatalogueProducts AS p
       WHERE p.supplierId = i.supplierId AND p.scanId = i.scanId) AS importedCount,
      CASE WHEN i.status IN ('complete', 'partial') THEN
        (SELECT COUNT(DISTINCT json_extract(p.document, '$.category'))
         FROM supplierCatalogueProducts AS p
         WHERE p.supplierId = i.supplierId AND p.scanId = i.scanId) END AS categoryCount
    FROM supplierCatalogueImports AS i WHERE supplierId = ?
  `)
    .get(supplierId)
  const outdated = current && Number(current.sourceVersion) < sourceVersion
  return {
    status: (outdated
      ? 'paused'
      : (current?.status ?? 'idle')) as PegolottiCatalogueState['status'],
    error: !outdated && typeof current?.error === 'string' ? current.error : null,
    ...(!outdated &&
      typeof current?.partialReason === 'string' && {
        partialReason: current.partialReason as NonNullable<
          PegolottiCatalogueState['partialReason']
        >
      }),
    updatedAt: !outdated && typeof current?.updatedAt === 'string' ? current.updatedAt : null,
    batches: outdated ? 0 : Number(current?.batches ?? 0),
    inspectedCount: outdated ? 0 : Number(current?.inspectedCount ?? 0),
    expectedCount:
      !outdated && typeof current?.expectedCount === 'number' ? current.expectedCount : null,
    ...(!outdated && typeof current?.scanId === 'string' && { runId: current.scanId }),
    ...(!outdated &&
      typeof current?.importedCount === 'number' && {
        importedCount: current.importedCount
      }),
    ...(!outdated &&
      typeof current?.categoryCount === 'number' && {
        categoryCount: current.categoryCount
      }),
    ...(!outdated &&
      typeof current?.missingCount === 'number' && {
        missingCount: current.missingCount
      }),
    ...(!outdated &&
      (current?.progressUnit === 'variants' || current?.progressUnit === 'products') && {
        progressUnit: current.progressUnit as NonNullable<PegolottiCatalogueState['progressUnit']>
      }),
    ...(!outdated &&
      typeof current?.failureReason === 'string' && {
        failureReason: current.failureReason as NonNullable<
          PegolottiCatalogueState['failureReason']
        >
      }),
    ...(!outdated && typeof current?.retryAt === 'string' && { retryAt: current.retryAt })
  }
}

// The import's progress as the service sees it, with its automatic resumes since the last progress.
export function readCatalogueImportActivity(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  sourceVersion: number,
  importing: boolean
) {
  const state = readCatalogueImportProgress(db, supplierId, sourceVersion)
  const resumes = db
    .prepare('SELECT interruptedResumes FROM supplierCatalogueImports WHERE supplierId = ?')
    .get(supplierId)?.interruptedResumes
  return {
    ...state,
    status: supplierCatalogueImportStatus(state.status, importing),
    interruptedResumes: typeof resumes === 'number' ? resumes : 0
  }
}

export function commitCatalogueImportProgress(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  scanId: string,
  page: SupplierCataloguePage,
  rejectedProducts: boolean,
  now: string
): void {
  const reason =
    rejectedProducts && page.partialReason === 'removed-products'
      ? 'unknown'
      : (page.partialReason ?? (page.incomplete || rejectedProducts ? 'unknown' : null))
  const counts = countCataloguePage(db, supplierId, page)
  const row = db
    .prepare(`
      UPDATE supplierCatalogueImports SET cursor = ?1, incomplete = MAX(incomplete, ?2),
        partialReason = CASE
          WHEN partialReason IS NULL OR ?3 = 'unrecognized-format'
            OR (?3 = 'portal-limit' AND partialReason <> 'unrecognized-format')
            OR (partialReason IN ('unknown', 'removed-products') AND ?3 IN ('variants','missing-details'))
            OR (partialReason = 'removed-products' AND ?3 = 'unknown')
          THEN ?3 ELSE partialReason END,
        updatedAt = ?4, batches = batches + 1, inspectedCount = inspectedCount + ?5,
        interruptedResumes = 0,
        expectedCount = CASE WHEN ?6 >= inspectedCount + ?5 THEN ?6 ELSE NULL END,
        progressUnit = coalesce(?7, progressUnit),
        missingCount = CASE WHEN ?8 IS NULL THEN missingCount ELSE coalesce(missingCount, 0) + ?8 END
      WHERE supplierId = ?9 AND scanId = ?10 AND status = 'running'
      RETURNING incomplete, partialReason, progressUnit, expectedCount, inspectedCount, missingCount
    `)
    .get(
      page.nextCursor,
      Number(reason !== null),
      reason,
      now,
      counts.inspected,
      page.progress?.expected ?? null,
      counts.unit,
      counts.missing,
      supplierId,
      scanId
    )
  if (!row) {
    throw new Error('Ce relevé de catalogue a été interrompu.')
  }
  if (page.nextCursor !== null) {
    return
  }
  const found = db
    .prepare('SELECT 1 FROM supplierCatalogueProducts WHERE supplierId = ? AND scanId = ? LIMIT 1')
    .get(supplierId, scanId)
  const mismatch =
    row.progressUnit === 'variants' &&
    page.progress?.expected != null &&
    page.progress.expected !== row.inspectedCount
  const missingDetailsRecovered = row.partialReason === 'missing-details' && row.missingCount === 0
  const complete =
    Boolean(found) &&
    !mismatch &&
    (!row.incomplete || row.partialReason === 'removed-products' || missingDetailsRecovered)
  if (complete && row.partialReason !== 'removed-products') {
    db.prepare('DELETE FROM supplierCatalogueProducts WHERE supplierId = ? AND scanId <> ?').run(
      supplierId,
      scanId
    )
  }
  db.prepare(`
    UPDATE supplierCatalogueImports SET status = ?, completedAt = updatedAt, failureReason = NULL,
      partialReason = CASE
      WHEN ? = 'complete' THEN NULL
      WHEN ? AND coalesce(partialReason,'') <> 'unrecognized-format' THEN 'portal-limit'
      ELSE coalesce(partialReason, 'unknown') END
    WHERE supplierId = ?
  `).run(
    complete ? 'complete' : 'partial',
    complete ? 'complete' : 'partial',
    Number(mismatch),
    supplierId
  )
}

export { supplierCatalogueImportStatus }
