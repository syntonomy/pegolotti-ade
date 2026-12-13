import type { PegolottiOrderCoverage } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import type { SupplierOrderCoverage } from './supplier-adapter'

export function initializeSupplierOrderCoverage(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierOrderCoverage (
      supplierId TEXT PRIMARY KEY REFERENCES suppliers(id),
      pages INTEGER NOT NULL CHECK (pages >= 0),
      complete INTEGER NOT NULL CHECK (complete IN (0, 1)),
      observedAt TEXT NOT NULL,
      scope TEXT CHECK (scope IN ('portal-latest'))
    );
  `)
  const columns = db.prepare('PRAGMA table_info(supplierOrderCoverage)').all()
  if (!columns.some((column) => column.name === 'scope')) {
    db.exec(
      "ALTER TABLE supplierOrderCoverage ADD COLUMN scope TEXT CHECK (scope IN ('portal-latest'))"
    )
  }
}

export function writeSupplierOrderCoverage(
  db: Database,
  supplierId: string,
  { pages, complete, scope }: SupplierOrderCoverage,
  observedAt: string
): void {
  db.prepare(`
    INSERT INTO supplierOrderCoverage (supplierId, pages, complete, observedAt, scope)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(supplierId) DO UPDATE SET
      pages = excluded.pages, complete = excluded.complete, observedAt = excluded.observedAt,
      scope = excluded.scope
  `).run(supplierId, pages, Number(complete), observedAt, scope ?? null)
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
    .prepare('SELECT supplierId, pages, complete, observedAt, scope FROM supplierOrderCoverage')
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
        observedAt: String(row.observedAt),
        ...(row.scope === 'portal-latest' && { scope: 'portal-latest' as const })
      }
    })
  }
  return coverage
}
