import type { PegolottiOrderCoverage } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import type { SupplierOrderCoverage } from './supplier-adapter'

export function initializeSupplierOrderCoverage(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierOrderCoverage (
      supplierId TEXT PRIMARY KEY REFERENCES suppliers(id),
      pages INTEGER NOT NULL CHECK (pages >= 0),
      complete INTEGER NOT NULL CHECK (complete IN (0, 1)),
      observedAt TEXT NOT NULL
    );
  `)
}

export function writeSupplierOrderCoverage(
  db: Database,
  supplierId: string,
  { pages, complete }: SupplierOrderCoverage,
  observedAt: string
): void {
  db.prepare(`
    INSERT INTO supplierOrderCoverage (supplierId, pages, complete, observedAt)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(supplierId) DO UPDATE SET
      pages = excluded.pages, complete = excluded.complete, observedAt = excluded.observedAt
  `).run(supplierId, pages, Number(complete), observedAt)
}

export function readSupplierOrderCoverage(db: Database): Map<string, PegolottiOrderCoverage> {
  const coverage = new Map<string, PegolottiOrderCoverage>()
  for (const row of db
    .prepare(`
      SELECT supplierId, count(*) AS orders, min(orderedOn) AS firstOrderedOn,
        max(orderedOn) AS lastOrderedOn
      FROM supplierOrders GROUP BY supplierId
    `)
    .all()) {
    coverage.set(String(row.supplierId), {
      orders: Number(row.orders),
      firstOrderedOn: typeof row.firstOrderedOn === 'string' ? row.firstOrderedOn : null,
      lastOrderedOn: typeof row.lastOrderedOn === 'string' ? row.lastOrderedOn : null,
      read: null
    })
  }
  for (const row of db
    .prepare('SELECT supplierId, pages, complete, observedAt FROM supplierOrderCoverage')
    .all()) {
    const supplierId = String(row.supplierId)
    coverage.set(supplierId, {
      ...(coverage.get(supplierId) ?? {
        orders: 0,
        firstOrderedOn: null,
        lastOrderedOn: null
      }),
      read: {
        pages: Number(row.pages),
        complete: row.complete === 1,
        observedAt: String(row.observedAt)
      }
    })
  }
  return coverage
}
