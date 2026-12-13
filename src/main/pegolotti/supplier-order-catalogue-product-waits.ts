import type Database from '../sqlite/sync-database'
import { hasEarlierProductCase } from './supplier-order-catalogue-case-proofs'

// Orders whose case for a purchased product waits on an earlier order's current case.
export function initializeSupplierOrderCatalogueProductWaits(db: Database): void {
  db.exec('BEGIN IMMEDIATE')
  try {
    const firstRun = !db
      .prepare(`SELECT 1 FROM sqlite_master
        WHERE type = 'table' AND name = 'supplierOrderCatalogueProductWaits'`)
      .get()
    db.exec(`
      CREATE TABLE IF NOT EXISTS supplierOrderCatalogueProductWaits (
        supplierId TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
        purchaseIdentity TEXT NOT NULL,
        orderId TEXT NOT NULL,
        PRIMARY KEY (supplierId, purchaseIdentity, orderId)
      );
      CREATE INDEX IF NOT EXISTS supplierOrderCatalogueProductWaitsByOrder
        ON supplierOrderCatalogueProductWaits (supplierId, orderId);
      CREATE TRIGGER IF NOT EXISTS supplierOrderCatalogueProductCaseRetired
      AFTER UPDATE OF current ON supplierOrderCatalogueCases
      WHEN OLD.current = 1 AND NEW.current = 0
      BEGIN
        INSERT INTO supplierOrderCatalogueChanges
        SELECT supplierId, orderId FROM supplierOrderCatalogueProductWaits
         WHERE supplierId = OLD.supplierId
           AND purchaseIdentity = json_extract(OLD.evidenceJson, '$.purchaseIdentity')
        ON CONFLICT (supplierId, orderId) DO NOTHING;
      END;
    `)
    if (firstRun) {
      // Earlier builds kept one case per order; later duplicates are retired, then re-examined so they wait.
      db.exec(`
        UPDATE supplierOrderCatalogueCases SET current = 0 WHERE current = 1 AND EXISTS (
          SELECT 1 FROM supplierOrderCatalogueCases AS earlier
          WHERE earlier.supplierId = supplierOrderCatalogueCases.supplierId AND earlier.current = 1
            AND json_extract(earlier.evidenceJson, '$.purchaseIdentity')
              = json_extract(supplierOrderCatalogueCases.evidenceJson, '$.purchaseIdentity')
            AND earlier.rowid < supplierOrderCatalogueCases.rowid);
        INSERT INTO supplierOrderCatalogueChanges
        SELECT DISTINCT retired.supplierId, retired.orderId FROM supplierOrderCatalogueCases AS retired
        WHERE retired.current = 0 AND EXISTS (
          SELECT 1 FROM supplierOrderCatalogueCases AS open
          WHERE open.supplierId = retired.supplierId AND open.current = 1
            AND json_extract(open.evidenceJson, '$.purchaseIdentity')
              = json_extract(retired.evidenceJson, '$.purchaseIdentity'))
        ON CONFLICT (supplierId, orderId) DO NOTHING;
      `)
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

// One case per purchased product; later orders wait and are re-examined when the open case retires.
export function keepFirstOrderProductCases<T extends { caseId: string; purchaseIdentity: string }>(
  db: Database,
  supplierId: string,
  orderId: string,
  candidates: readonly T[]
): T[] {
  const products = new Set<string>()
  const waiting = new Set<string>()
  const cases = candidates.filter(({ caseId, purchaseIdentity }) => {
    if (products.has(purchaseIdentity)) {
      return false
    }
    products.add(purchaseIdentity)
    if (hasEarlierProductCase(db, supplierId, caseId, purchaseIdentity)) {
      waiting.add(purchaseIdentity)
      return false
    }
    return true
  })
  db.prepare(`DELETE FROM supplierOrderCatalogueProductWaits
    WHERE supplierId = ? AND orderId = ?`).run(supplierId, orderId)
  const wait = db.prepare(`INSERT INTO supplierOrderCatalogueProductWaits
    (supplierId, purchaseIdentity, orderId) VALUES (?, ?, ?)`)
  for (const purchaseIdentity of waiting) {
    wait.run(supplierId, purchaseIdentity, orderId)
  }
  return cases
}
