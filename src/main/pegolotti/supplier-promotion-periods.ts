import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiPromotionPeriod } from '../../shared/pegolotti-catalogue'
import type Database from '../sqlite/sync-database'

export type SupplierPromotionSnapshot = {
  id: string
  label: string
  keywords: string
  document: string
}

export function initializeSupplierPromotionPeriods(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierPromotionPeriods (
      periodId INTEGER PRIMARY KEY,
      supplierId TEXT NOT NULL REFERENCES suppliers(id),
      id TEXT NOT NULL,
      store TEXT NOT NULL,
      firstSeenAt TEXT NOT NULL,
      lastSeenAt TEXT NOT NULL,
      endedAt TEXT,
      label TEXT NOT NULL,
      keywords TEXT NOT NULL,
      document TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS supplierPromotionOpenPeriod
      ON supplierPromotionPeriods(supplierId, store, id) WHERE endedAt IS NULL;
    CREATE INDEX IF NOT EXISTS supplierPromotionPeriodsByProduct
      ON supplierPromotionPeriods(supplierId, id, lastSeenAt DESC, periodId DESC);
    CREATE VIEW IF NOT EXISTS supplierPromotionHistoryProducts AS
      SELECT supplierId, id, label, keywords, json_remove(document, '$.promotion') AS document
      FROM supplierPromotionPeriods AS history
      WHERE periodId = (
        SELECT periodId FROM supplierPromotionPeriods AS product
        WHERE product.supplierId = history.supplierId AND product.id = history.id
        ORDER BY lastSeenAt DESC, periodId DESC LIMIT 1
      );
    INSERT OR IGNORE INTO supplierPromotionPeriods
      (supplierId, id, store, firstSeenAt, lastSeenAt, label, keywords, document)
    SELECT snapshot.supplierId, snapshot.id, coalesce((
        SELECT json_extract(attribute.value, '$.value')
        FROM json_each(snapshot.document, '$.attributes') AS attribute
        WHERE snapshot.supplierId = 'metro'
          AND json_extract(attribute.value, '$.name') = 'Halle METRO' LIMIT 1
      ), ''), json_extract(snapshot.document, '$.observedAt'),
      json_extract(snapshot.document, '$.observedAt'), snapshot.label, snapshot.keywords,
      snapshot.document
    FROM supplierPromotionProducts AS snapshot
    WHERE json_type(snapshot.document, '$.observedAt') = 'text'
      AND json_extract(snapshot.document, '$.promotion') = 'active'
      AND NOT EXISTS (
        SELECT 1 FROM supplierPromotionPeriods AS history
        WHERE history.supplierId = snapshot.supplierId AND history.id = snapshot.id
      );
  `)
}

export function recordSupplierPromotionPeriods(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  result: {
    store?: string
    checkedAt: string
    offers: readonly SupplierPromotionSnapshot[]
    complete: boolean
    observedRegularIds?: string[]
  }
): void {
  const store = result.store ?? ''
  const upsert = db.prepare(`
    INSERT INTO supplierPromotionPeriods
      (supplierId, id, store, firstSeenAt, lastSeenAt, label, keywords, document)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(supplierId, store, id) WHERE endedAt IS NULL DO UPDATE SET
      lastSeenAt = excluded.lastSeenAt, label = excluded.label, keywords = excluded.keywords,
      document = excluded.document
  `)
  for (const { id, label, keywords, document } of result.offers) {
    upsert.run(supplierId, id, store, result.checkedAt, result.checkedAt, label, keywords, document)
  }

  const stillOffered = new Set(result.offers.map(({ id }) => id))
  const regular = new Set(result.observedRegularIds)
  const close = db.prepare('UPDATE supplierPromotionPeriods SET endedAt = ? WHERE periodId = ?')
  const open = db
    .prepare(`
      SELECT periodId, id FROM supplierPromotionPeriods
      WHERE supplierId = ? AND store = ? AND endedAt IS NULL
    `)
    .all(supplierId, store)
  for (const { periodId, id } of open) {
    const product = String(id)
    if (!stillOffered.has(product) && (result.complete || regular.has(product))) {
      close.run(result.checkedAt, Number(periodId))
    }
  }
}

export function readSupplierPromotionPeriods(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  id: string
): PegolottiPromotionPeriod[] | undefined {
  const rows = db
    .prepare(`
      SELECT firstSeenAt, lastSeenAt, endedAt, store,
        json_type(document, '$.invoicePromotion') AS invoiceEvidence,
        json_extract(document, '$.amountMicros') AS amountMicros,
        json_extract(document, '$.taxBasis') AS taxBasis
      FROM supplierPromotionPeriods
      WHERE supplierId = ? AND id = ? ORDER BY lastSeenAt DESC, periodId DESC
    `)
    .all(supplierId, id)
  return rows.length
    ? rows.map(
        ({ firstSeenAt, lastSeenAt, endedAt, store, invoiceEvidence, amountMicros, taxBasis }) => ({
          firstSeenAt: String(firstSeenAt),
          lastSeenAt: String(lastSeenAt),
          endedAt: typeof endedAt === 'string' ? endedAt : null,
          ...(typeof store === 'string' && store && { store }),
          ...(invoiceEvidence === 'array' && {
            source: 'invoice' as const,
            ...(typeof amountMicros === 'number' && { amountMicros }),
            ...((taxBasis === 'HT' || taxBasis === 'TTC') && { taxBasis })
          })
        })
      )
    : undefined
}
