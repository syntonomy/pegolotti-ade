import type Database from '../sqlite/sync-database'
import type { SupplierOrderCatalogueCaseRef } from './supplier-order-catalogue-cases'

export function initializeSupplierOrderCatalogueCaseEvidence(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierOrderCatalogueCases (
      supplierId TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
      orderId TEXT NOT NULL,
      caseId TEXT NOT NULL,
      evidenceRevision TEXT NOT NULL,
      evidenceJson TEXT NOT NULL CHECK(json_valid(evidenceJson)),
      current INTEGER NOT NULL CHECK(current IN (0, 1)),
      PRIMARY KEY (supplierId, caseId)
    );
    CREATE INDEX IF NOT EXISTS supplierOrderCatalogueCasesByOrder
      ON supplierOrderCatalogueCases (supplierId, orderId) WHERE current = 1;
    CREATE TABLE IF NOT EXISTS supplierOrderCatalogueCaseProofs (
      supplierId TEXT NOT NULL, caseId TEXT NOT NULL, evidenceRevision TEXT NOT NULL,
      evidenceJson TEXT NOT NULL CHECK(json_valid(evidenceJson)),
      PRIMARY KEY (supplierId, caseId, evidenceRevision),
      FOREIGN KEY (supplierId, caseId) REFERENCES supplierOrderCatalogueCases(supplierId, caseId) ON DELETE CASCADE
    );
  `)
}

export function archiveSupplierOrderCatalogueCaseProof(
  db: Database,
  { supplierId, caseId, evidenceRevision }: SupplierOrderCatalogueCaseRef,
  evidenceJson: string
): void {
  db.prepare(`INSERT INTO supplierOrderCatalogueCaseProofs
    (supplierId, caseId, evidenceRevision, evidenceJson) VALUES (?, ?, ?, ?)
    ON CONFLICT (supplierId, caseId, evidenceRevision) DO NOTHING`).run(
    supplierId,
    caseId,
    evidenceRevision,
    evidenceJson
  )
}

export function readSupplierOrderCatalogueCaseProof(
  db: Database,
  { supplierId, caseId, evidenceRevision }: SupplierOrderCatalogueCaseRef
): string | null {
  const row = db
    .prepare(`SELECT evidenceJson FROM supplierOrderCatalogueCaseProofs
    WHERE supplierId = ? AND caseId = ? AND evidenceRevision = ?
    UNION ALL
    SELECT evidenceJson FROM supplierOrderCatalogueCases
    WHERE supplierId = ? AND caseId = ? AND evidenceRevision = ?
    LIMIT 1`)
    .get(supplierId, caseId, evidenceRevision, supplierId, caseId, evidenceRevision)
  return typeof row?.evidenceJson === 'string' ? row.evidenceJson : null
}
