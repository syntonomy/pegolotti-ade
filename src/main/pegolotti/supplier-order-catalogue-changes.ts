import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import { readOrderCaseEvidenceCandidates } from './supplier-order-catalogue-evidence'
import { initializeSupplierOrderCatalogueProductWaits } from './supplier-order-catalogue-product-waits'

export type SupplierOrderCatalogueChange = { supplierId: PegolottiLiveSupplierId; orderId: string }

export function initializeSupplierOrderCatalogueChanges(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierOrderCatalogueChanges (
      supplierId TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
      orderId TEXT NOT NULL,
      PRIMARY KEY (supplierId, orderId)
    );
    CREATE TRIGGER IF NOT EXISTS supplierOrderCatalogueChangeAdded AFTER INSERT ON supplierOrders
    BEGIN
      INSERT INTO supplierOrderCatalogueChanges VALUES (NEW.supplierId, NEW.id)
        ON CONFLICT (supplierId, orderId) DO NOTHING;
    END;
    CREATE TRIGGER IF NOT EXISTS supplierOrderCatalogueChangeUpdated AFTER UPDATE ON supplierOrders
    WHEN OLD.reference IS NOT NEW.reference OR OLD.orderedOn IS NOT NEW.orderedOn
      OR OLD.status IS NOT NEW.status OR OLD.detailsStatus IS NOT NEW.detailsStatus
      OR OLD.linesJson IS NOT NEW.linesJson OR OLD.source IS NOT NEW.source
      OR OLD.sourceInvoiceId IS NOT NEW.sourceInvoiceId
      OR OLD.sourceInvoiceIssuedOn IS NOT NEW.sourceInvoiceIssuedOn
    BEGIN
      INSERT INTO supplierOrderCatalogueChanges VALUES (NEW.supplierId, NEW.id)
        ON CONFLICT (supplierId, orderId) DO NOTHING;
    END;
    CREATE TRIGGER IF NOT EXISTS supplierOrderCatalogueChangeRemoved AFTER DELETE ON supplierOrders
    BEGIN
      INSERT INTO supplierOrderCatalogueChanges
      SELECT OLD.supplierId, OLD.id WHERE EXISTS (SELECT 1 FROM suppliers WHERE id = OLD.supplierId)
      ON CONFLICT (supplierId, orderId) DO NOTHING;
    END;
    CREATE TRIGGER IF NOT EXISTS supplierOrderCatalogueInvoiceProofChanged
    AFTER UPDATE OF result ON supplierInvoiceAnalyses
    WHEN json_extract(OLD.result, '$.lines') IS NOT json_extract(NEW.result, '$.lines')
      OR json_extract(OLD.result, '$.documentType') IS NOT json_extract(NEW.result, '$.documentType')
    BEGIN
      INSERT INTO supplierOrderCatalogueChanges
      SELECT supplierId, id FROM supplierOrders
       WHERE supplierId = NEW.supplierId AND source = 'invoice' AND sourceInvoiceId = NEW.invoiceId
      ON CONFLICT (supplierId, orderId) DO NOTHING;
    END;
    CREATE TRIGGER IF NOT EXISTS supplierOrderCatalogueChangeCatalogueSettled
    AFTER UPDATE OF status ON supplierCatalogueImports
    WHEN OLD.status = 'running' AND NEW.status IN ('complete', 'partial')
    BEGIN
      INSERT INTO supplierOrderCatalogueChanges
      SELECT DISTINCT supplierId, orderId FROM supplierOrderCatalogueCases
       WHERE supplierId = NEW.supplierId AND current = 1
      ON CONFLICT (supplierId, orderId) DO NOTHING;
    END;
  `)
  for (const [table, name, event] of [
    ['restaurantProducts', 'ProductAdded', 'INSERT'],
    ['restaurantProducts', 'ProductChanged', 'UPDATE OF name, unit, mergedInto'],
    ['restaurantProducts', 'ProductRemoved', 'DELETE'],
    ['restaurantProductOffers', 'ReferenceAdded', 'INSERT'],
    ['restaurantProductOffers', 'ReferenceChanged', 'UPDATE OF offerWhenLinked, productId'],
    ['restaurantProductOffers', 'ReferenceRemoved', 'DELETE']
  ]) {
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) {
      db.exec(`CREATE TRIGGER IF NOT EXISTS supplierOrderCatalogueStore${name}
        AFTER ${event} ON ${table} BEGIN
          INSERT INTO supplierOrderCatalogueChanges
          SELECT DISTINCT supplierId, orderId FROM supplierOrderCatalogueCases
          WHERE current = 1 AND coalesce(json_array_length(evidenceJson, '$.storeCandidates'), 0) > 0
          ON CONFLICT (supplierId, orderId) DO NOTHING;
        END;`)
    }
  }
  initializeSupplierOrderCatalogueProductWaits(db)
}

export function enqueueHistoricalSupplierOrderCatalogueChanges(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierOrderCatalogueHistorySeed (
      singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
      revision INTEGER NOT NULL DEFAULT 1
    );
  `)
  db.exec('BEGIN IMMEDIATE')
  try {
    if (
      !db
        .prepare('PRAGMA table_info(supplierOrderCatalogueHistorySeed)')
        .all()
        .some(({ name }) => name === 'revision')
    ) {
      db.exec(
        'ALTER TABLE supplierOrderCatalogueHistorySeed ADD COLUMN revision INTEGER NOT NULL DEFAULT 1'
      )
    }
    const seed = db
      .prepare(`INSERT INTO supplierOrderCatalogueHistorySeed (singleton, revision) VALUES (1, 2)
        ON CONFLICT(singleton) DO UPDATE SET revision = excluded.revision
        WHERE supplierOrderCatalogueHistorySeed.revision < excluded.revision`)
      .run()
    if (seed.changes > 0) {
      db.exec(`INSERT INTO supplierOrderCatalogueChanges
        SELECT supplierId, id FROM supplierOrders WHERE detailsStatus = 'available'
        ON CONFLICT (supplierId, orderId) DO NOTHING;`)
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function readReadySupplierOrderCatalogueChanges(
  db: Database,
  suppliers: readonly PegolottiLiveSupplierId[],
  limit: number
): SupplierOrderCatalogueChange[] {
  const parameters = suppliers.map(() => '?').join(', ')
  const changes = db
    .prepare(`SELECT change.supplierId, change.orderId, catalogue.status,
      orders.id AS existingOrder FROM supplierOrderCatalogueChanges AS change
      LEFT JOIN supplierCatalogueImports AS catalogue ON catalogue.supplierId = change.supplierId
      LEFT JOIN supplierOrders AS orders ON orders.supplierId = change.supplierId AND orders.id = change.orderId
      WHERE change.supplierId IN (${parameters}) ORDER BY change.rowid`)
    .iterate(...suppliers)
  const ready: SupplierOrderCatalogueChange[] = []
  for (const { supplierId, orderId, status, existingOrder } of changes) {
    if (
      isPegolottiLiveSupplierId(supplierId) &&
      typeof orderId === 'string' &&
      (status === 'complete' ||
        status === 'partial' ||
        existingOrder === null ||
        readOrderCaseEvidenceCandidates(db, supplierId, orderId)?.some(
          ({ storeCandidates }) => storeCandidates?.length
        ))
    ) {
      ready.push({ supplierId, orderId })
      if (ready.length >= limit) {
        break
      }
    }
  }
  return ready
}
