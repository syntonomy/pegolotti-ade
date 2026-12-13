import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiCatalogueFilters,
  PegolottiPromotionDailyCheck,
  PegolottiPromotionRunReceipt
} from '../../shared/pegolotti-catalogue'
import { pegolottiPromotionRunIdSchema } from '../../shared/pegolotti-promotion-run-card'
import type Database from '../sqlite/sync-database'
import type { SupplierPromotionCollection } from './supplier-adapter'
import { foldCatalogueText } from './supplier-catalogue'
import { readSupplierCatalogueFacets, readSupplierCataloguePage } from './supplier-catalogue-query'
import type { SupplierFailureDiagnostic } from './supplier-failure-log'
import {
  initializeSupplierPromotionPeriods,
  readSupplierPromotionPeriods,
  recordSupplierPromotionPeriods
} from './supplier-promotion-periods'
import {
  initializeSupplierPromotionRunReceipts,
  readSupplierPromotionCheck,
  readSupplierPromotionRunReceipt,
  writeSupplierPromotionRunReceipt
} from './supplier-promotion-run-receipts'
import { SUPPLIER_PROMOTION_PRODUCT_LIMIT } from './supplier-promotion-catalogue'
import { qualifyCatalogueProduct } from './catalogue-product-quality'

export function initializeSupplierPromotionSchema(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierPromotionChecks (
      supplierId TEXT PRIMARY KEY REFERENCES suppliers(id),
      provisioned INTEGER NOT NULL DEFAULT 0,
      runId TEXT, status TEXT, checkedAt TEXT, lastSuccessAt TEXT, coverage TEXT, count INTEGER
    );
    CREATE TABLE IF NOT EXISTS supplierPromotionProducts (
      supplierId TEXT NOT NULL REFERENCES suppliers(id),
      id TEXT NOT NULL, label TEXT NOT NULL, keywords TEXT NOT NULL, document TEXT NOT NULL,
      PRIMARY KEY (supplierId, id)
    );
    CREATE INDEX IF NOT EXISTS supplierPromotionProductsByName
      ON supplierPromotionProducts(supplierId, label, id);
  `)
  initializeSupplierPromotionRunReceipts(db)
  initializeSupplierPromotionPeriods(db)
}

function readLatestCheck(
  db: Database,
  supplierId: PegolottiLiveSupplierId
): PegolottiPromotionDailyCheck | null {
  const row = db
    .prepare(`
      SELECT runId, status, checkedAt, lastSuccessAt, coverage, count
      FROM supplierPromotionChecks WHERE supplierId = ?
    `)
    .get(supplierId)
  const check = readSupplierPromotionCheck(row)
  const runId = pegolottiPromotionRunIdSchema.safeParse(row?.runId)
  return check && runId.success ? { ...check, runId: runId.data } : check
}

export class SupplierPromotionStorage {
  constructor(private readonly withDatabase: <T>(work: (db: Database) => T) => T) {}

  hasProvisionedSchedule(supplierId: PegolottiLiveSupplierId): boolean {
    return this.withDatabase(
      (db) =>
        db
          .prepare('SELECT provisioned FROM supplierPromotionChecks WHERE supplierId = ?')
          .get(supplierId)?.provisioned === 1
    )
  }

  markScheduleProvisioned(supplierId: PegolottiLiveSupplierId): void {
    this.withDatabase((db) =>
      db
        .prepare(`
        INSERT INTO supplierPromotionChecks (supplierId, provisioned) VALUES (?, 1)
        ON CONFLICT (supplierId) DO UPDATE SET provisioned = 1
      `)
        .run(supplierId)
    )
  }

  latest(supplierId: PegolottiLiveSupplierId): PegolottiPromotionDailyCheck | null {
    return this.withDatabase((db) => readLatestCheck(db, supplierId))
  }

  invalidate(supplierId: PegolottiLiveSupplierId): void {
    this.withDatabase((db) =>
      db
        .prepare(`
          UPDATE supplierPromotionChecks SET runId = NULL, status = NULL,
            checkedAt = NULL, coverage = NULL, count = NULL
          WHERE supplierId = ?
        `)
        .run(supplierId)
    )
  }

  receipt(supplierId: PegolottiLiveSupplierId, runId: string): PegolottiPromotionRunReceipt | null {
    return this.withDatabase((db) => readSupplierPromotionRunReceipt(db, supplierId, runId))
  }

  periods(supplierId: PegolottiLiveSupplierId, productId: string) {
    return this.withDatabase((db) => readSupplierPromotionPeriods(db, supplierId, productId) ?? [])
  }

  list(
    supplierId: PegolottiLiveSupplierId,
    query: string,
    offset: number,
    limit: number,
    filters?: PegolottiCatalogueFilters
  ) {
    const source = filters?.promotionHistory ? 'history' : 'daily'
    return this.withDatabase((db) => ({
      ...readSupplierCataloguePage(db, supplierId, query, offset, limit, filters, source),
      ...(filters && { facets: readSupplierCatalogueFacets(db, supplierId, source) })
    }))
  }

  record(
    supplierId: PegolottiLiveSupplierId,
    runId: string,
    result: SupplierPromotionCollection | 'failed' | 'needs_login',
    diagnostic?: SupplierFailureDiagnostic,
    catalogue?: { sourceVersion: number; accountKey: string }
  ): void {
    const checkedAt = new Date().toISOString()
    this.withDatabase((db) => {
      db.exec('BEGIN IMMEDIATE')
      try {
        if (
          catalogue &&
          !db
            .prepare(`SELECT 1 FROM supplierCatalogueImports imported
          JOIN supplierAccounts account ON account.supplierId = imported.supplierId
          WHERE imported.supplierId = ? AND imported.scanId = ? AND imported.sourceVersion = ?
            AND imported.status = 'complete' AND account.accountKey = ?`)
            .get(supplierId, runId, catalogue.sourceVersion, catalogue.accountKey)
        ) {
          throw new Error('Le compte ou le relevé des promotions a changé avant publication.')
        }
        if (readSupplierPromotionRunReceipt(db, supplierId, runId)) {
          db.exec('COMMIT')
          return
        }
        if (typeof result === 'string') {
          writeSupplierPromotionRunReceipt(db, supplierId, runId, {
            status: result,
            checkedAt,
            lastSuccessAt: readLatestCheck(db, supplierId)?.lastSuccessAt ?? null,
            coverage: null,
            count: null,
            diagnostic
          })
          db.prepare(`
            INSERT INTO supplierPromotionChecks (supplierId, runId, status, checkedAt)
            VALUES (?, ?, ?, ?)
            ON CONFLICT (supplierId) DO UPDATE SET
              runId = excluded.runId, status = excluded.status, checkedAt = excluded.checkedAt
          `).run(supplierId, runId, result, checkedAt)
          db.exec('COMMIT')
          return
        }
        const rows = new Map(
          result.products
            .filter(
              (offer) => offer.promotion === 'active' && offer.promotionEvidence !== undefined
            )
            .map((offer) => [offer.id, offer])
        )
        const snapshot = [...rows.values()].map((offer) => ({
          id: offer.id,
          label: foldCatalogueText(offer.name),
          keywords: foldCatalogueText(
            [offer.name, offer.reference, offer.category, offer.brand, offer.variant]
              .filter(Boolean)
              .join(' ')
          ),
          document: JSON.stringify(
            qualifyCatalogueProduct({ ...offer, supplierId, observedAt: checkedAt })
          )
        }))
        recordSupplierPromotionPeriods(db, supplierId, {
          store: result.store,
          checkedAt,
          offers: snapshot,
          complete: result.coverage === 'listed',
          observedRegularIds: result.observedRegularIds
        })
        db.prepare('DELETE FROM supplierPromotionProducts WHERE supplierId = ?').run(supplierId)
        const insert = db.prepare(`
          INSERT INTO supplierPromotionProducts (supplierId, id, label, keywords, document)
          VALUES (?, ?, ?, ?, ?)
        `)
        for (const { id, label, keywords, document } of snapshot.slice(
          0,
          SUPPLIER_PROMOTION_PRODUCT_LIMIT
        )) {
          insert.run(supplierId, id, label, keywords, document)
        }
        const coverage = rows.size > SUPPLIER_PROMOTION_PRODUCT_LIMIT ? 'partial' : result.coverage
        const count = Math.min(SUPPLIER_PROMOTION_PRODUCT_LIMIT, rows.size)
        writeSupplierPromotionRunReceipt(db, supplierId, runId, {
          status: 'done',
          checkedAt,
          lastSuccessAt: checkedAt,
          coverage,
          count,
          store: result.store
        })
        db.prepare(`
          INSERT INTO supplierPromotionChecks
            (supplierId, runId, status, checkedAt, lastSuccessAt, coverage, count)
          VALUES (?, ?, 'done', ?, ?, ?, ?)
          ON CONFLICT (supplierId) DO UPDATE SET runId = excluded.runId, status = excluded.status,
            checkedAt = excluded.checkedAt, lastSuccessAt = excluded.lastSuccessAt,
            coverage = excluded.coverage, count = excluded.count
        `).run(supplierId, runId, checkedAt, checkedAt, coverage, count)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    })
  }
}
