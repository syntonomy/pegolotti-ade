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
    UPDATE supplierOrderCatalogueCases SET current = 0 WHERE current = 1 AND EXISTS (
      SELECT 1 FROM supplierOrderCatalogueCases AS earlier
      WHERE earlier.supplierId = supplierOrderCatalogueCases.supplierId AND earlier.current = 1
        AND earlier.rowid < supplierOrderCatalogueCases.rowid
        AND json_extract(earlier.evidenceJson, '$.purchaseIdentity')
          = json_extract(supplierOrderCatalogueCases.evidenceJson, '$.purchaseIdentity'));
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

// One case per purchased product: a later order's case for it waits on the earliest current one.
export function hasEarlierProductCase(
  db: Database,
  supplierId: string,
  caseId: string,
  purchaseIdentity: string
): boolean {
  return Boolean(
    db
      .prepare(`SELECT 1 FROM supplierOrderCatalogueCases AS other
      WHERE other.supplierId = ? AND other.current = 1 AND other.caseId <> ?
        AND json_extract(other.evidenceJson, '$.purchaseIdentity') = ?
        AND other.rowid < coalesce((SELECT rowid FROM supplierOrderCatalogueCases
          WHERE supplierId = ? AND caseId = ?), 9223372036854775807) LIMIT 1`)
      .get(supplierId, caseId, purchaseIdentity, supplierId, caseId)
  )
}
