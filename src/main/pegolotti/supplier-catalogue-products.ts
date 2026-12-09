import { commitSupplierCataloguePage } from './supplier-catalogue-page-commit'
import type { VerifiedCatalogueSourceAbsence } from './supplier-catalogue-source-evidence'
import { randomUUID } from 'node:crypto'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiCatalogueFilters,
  PegolottiCataloguePage,
  PegolottiCatalogueProduct
} from '../../shared/pegolotti-catalogue'
import type Database from '../sqlite/sync-database'
import {
  readCatalogueImportProgress,
  supplierCatalogueImportStatus
} from './supplier-catalogue-state'
import type { SupplierAdapter, SupplierCataloguePage } from './supplier-adapter'
import { readCatalogueIdentityRelations } from './supplier-catalogue-identity'
import {
  readSupplierCatalogueFacets,
  readSupplierCataloguePage,
  readSupplierCatalogueProduct
} from './supplier-catalogue-query'
import type { SupplierFailureDiagnostic } from './supplier-failure-log'
import type { SupplierCatalogueResume } from './supplier-catalogue-retry'
import { isSupplierDispatchObservationForProduct } from './supplier-catalogue-live-offer'
import {
  canRefreshSupplierStock,
  readSupplierStockHistory,
  supplierStockWriter
} from './supplier-stock-history'
import { supplierCatalogueSourceStatus } from './supplier-catalogue-source-status'
import { readPegolottiCatalogueProduct } from './product-measurements'

export { initializeSupplierCatalogueProducts } from './supplier-catalogue-state'

const maxCursorBytes = 96 * 1024
type CatalogueFacets = NonNullable<PegolottiCataloguePage['facets']>
function timestamp(): string {
  return new Date().toISOString()
}

export class SupplierCatalogueProducts {
  private readonly facets = new Map<PegolottiLiveSupplierId, CatalogueFacets>()

  constructor(
    private readonly withDatabase: <T>(work: (db: Database) => T) => T,
    private readonly onSettled?: (supplierId: PegolottiLiveSupplierId) => void
  ) {}

  sourceStatus(supplierId: PegolottiLiveSupplierId, accountKey: string) {
    return supplierCatalogueSourceStatus(this.withDatabase, supplierId, accountKey)
  }

  invalidate(supplierId: PegolottiLiveSupplierId): void {
    this.facets.delete(supplierId)
    this.withDatabase((db) =>
      db
        .prepare(`UPDATE supplierCatalogueImports SET status='idle', cursor=NULL,
        incomplete=0, error=NULL, partialReason=NULL, failureReason=NULL, retryAt=NULL,
        stockChecked=0, progressUnit=NULL, missingCount=NULL, batches=0, inspectedCount=0,
        expectedCount=NULL, updatedAt=? WHERE supplierId=?`)
        .run(timestamp(), supplierId)
    )
  }

  checkSource(supplierId: PegolottiLiveSupplierId, accountKey: string, value: string) {
    return this.sourceStatus(supplierId, accountKey).check(value)
  }

  recordSourceUnavailable(
    supplierId: PegolottiLiveSupplierId,
    accountKey: string,
    proof: VerifiedCatalogueSourceAbsence
  ) {
    return this.sourceStatus(supplierId, accountKey).unavailable(proof)
  }

  recordSourceAvailable(supplierId: PegolottiLiveSupplierId, accountKey: string, value: string) {
    return this.sourceStatus(supplierId, accountKey).available(value)
  }

  progress(supplierId: PegolottiLiveSupplierId, sourceVersion = 0) {
    return this.withDatabase((db) => {
      const count = db
        .prepare('SELECT count(*) AS total FROM supplierCatalogueProducts WHERE supplierId = ?')
        .get(supplierId)
      return {
        ...readCatalogueImportProgress(db, supplierId, sourceVersion),
        count: Number(count?.total ?? 0),
        qualityWarningCount: Number(
          db
            .prepare(`SELECT count(*) AS total
          FROM supplierCatalogueProducts AS product
          JOIN supplierCatalogueImports AS imported ON imported.supplierId=product.supplierId
          WHERE product.supplierId=? AND product.scanId=imported.scanId
          AND json_array_length(json_extract(product.document, '$.qualityIssues')) > 0`)
            .get(supplierId)?.total ?? 0
        )
      }
    })
  }

  importProgress(
    supplierId: PegolottiLiveSupplierId,
    adapter: Pick<SupplierAdapter, 'catalogueSourceVersion'>,
    importing: boolean
  ) {
    return this.withDatabase((db) => {
      const state = readCatalogueImportProgress(db, supplierId, adapter.catalogueSourceVersion ?? 0)
      return { ...state, status: supplierCatalogueImportStatus(state.status, importing) }
    })
  }

  list(
    supplierId: PegolottiLiveSupplierId,
    query: string,
    offset: number,
    limit: number,
    filters?: PegolottiCatalogueFilters
  ): Omit<PegolottiCataloguePage, 'state'> {
    return this.withDatabase((db) => {
      const page = readSupplierCataloguePage(db, supplierId, query, offset, limit, filters)
      if (!filters) {
        return page
      }
      const facets = this.facets.get(supplierId) ?? readSupplierCatalogueFacets(db, supplierId)
      this.facets.set(supplierId, facets)
      return { ...page, facets }
    })
  }

  product(
    supplierId: PegolottiLiveSupplierId,
    productId: string
  ): PegolottiCatalogueProduct | null {
    return this.withDatabase((db) => readSupplierCatalogueProduct(db, supplierId, productId))
  }

  relatedProducts(
    supplierId: PegolottiLiveSupplierId,
    productId: string,
    supplierIds: readonly PegolottiLiveSupplierId[]
  ) {
    return this.withDatabase((db) => {
      const product = readSupplierCatalogueProduct(db, supplierId, productId)
      return product ? readCatalogueIdentityRelations(db, product, supplierIds) : null
    })
  }

  stockHistory(supplierId: PegolottiLiveSupplierId, productId: string) {
    return this.withDatabase((db) => {
      const product = readSupplierCatalogueProduct(db, supplierId, productId)
      return product ? readSupplierStockHistory(db, product) : []
    })
  }

  canRefreshStock(
    supplierId: PegolottiLiveSupplierId,
    accountKey: string,
    sourceVersion: number
  ): boolean {
    return this.withDatabase((db) =>
      canRefreshSupplierStock(db, supplierId, accountKey, sourceVersion)
    )
  }

  recordStockObservation(product: PegolottiCatalogueProduct, accountKey: string): void {
    if (product.stockEvidence?.reportedQuantity != null) {
      this.withDatabase((db) =>
        supplierStockWriter(db, product.supplierId, accountKey)(product, product.observedAt)
      )
    }
  }

  recordDispatchObservation(
    previous: PegolottiCatalogueProduct,
    observed: PegolottiCatalogueProduct,
    accountKey?: string
  ): PegolottiCatalogueProduct | null {
    if (!isSupplierDispatchObservationForProduct(previous, observed)) {
      return null
    }
    if (accountKey) {
      this.recordStockObservation(observed, accountKey)
    }
    if (
      observed.amountCents == null ||
      !Number.isSafeInteger(observed.amountCents) ||
      observed.amountCents < 0 ||
      !observed.taxBasis
    ) {
      return observed
    }
    const fresh = readPegolottiCatalogueProduct(
      JSON.stringify({
        ...previous,
        amountCents: observed.amountCents,
        taxBasis: observed.taxBasis,
        vatRate: observed.vatRate,
        priceBasis: observed.priceBasis,
        fulfillment: observed.fulfillment,
        prices: observed.prices,
        availability: observed.availability,
        stockEvidence: observed.stockEvidence,
        minQuantity: observed.minQuantity ?? previous.minQuantity,
        quantityStep: observed.quantityStep ?? previous.quantityStep,
        observedAt: observed.observedAt
      })
    )
    return this.withDatabase((db) =>
      db
        .prepare(`UPDATE supplierCatalogueProducts SET document=?
        WHERE supplierId=? AND id=? AND json_extract(document, '$.observedAt')=? RETURNING id`)
        .get(JSON.stringify(fresh), previous.supplierId, previous.id, previous.observedAt)
        ? readPegolottiCatalogueProduct(JSON.stringify(observed))
        : null
    )
  }

  begin(
    supplierId: PegolottiLiveSupplierId,
    sourceVersion = 0,
    resume?: SupplierCatalogueResume
  ): { scanId: string; cursor: string | null } {
    return this.withDatabase((db) => {
      const old = db
        .prepare(
          'SELECT status, scanId, cursor, sourceVersion, progressUnit FROM supplierCatalogueImports WHERE supplierId = ?'
        )
        .get(supplierId)
      if (
        resume &&
        !db
          .prepare(`SELECT 1 FROM supplierCatalogueImports imported
        JOIN supplierAccounts account ON account.supplierId = imported.supplierId
        WHERE imported.supplierId = ? AND imported.scanId = ? AND imported.sourceVersion = ?
          AND imported.status = 'failed' AND imported.failureReason IN ('temporary-unavailable', 'rate-limited')
          AND account.accountKey = ?`)
          .get(supplierId, resume.scanId, sourceVersion, resume.accountKey)
      ) {
        throw new Error('Le compte, le connecteur ou le relevé à reprendre a changé.')
      }
      if (
        old?.sourceVersion === sourceVersion &&
        (typeof old.cursor === 'string' || resume) &&
        (supplierId !== 'metro' || old.progressUnit === 'variants') &&
        ['running', 'paused', 'failed'].includes(String(old.status))
      ) {
        db.prepare(`
          UPDATE supplierCatalogueImports SET status = 'running', error = NULL, updatedAt = ?,
            failureReason = NULL, retryAt = NULL
          WHERE supplierId = ?
        `).run(timestamp(), supplierId)
        return {
          scanId: String(old.scanId),
          cursor: typeof old.cursor === 'string' ? old.cursor : null
        }
      }
      const scanId = randomUUID()
      db.prepare(`
        INSERT INTO supplierCatalogueImports (supplierId, scanId, status, updatedAt, sourceVersion)
        VALUES (?, ?, 'running', ?, ?)
        ON CONFLICT(supplierId) DO UPDATE SET scanId = excluded.scanId, updatedAt = excluded.updatedAt,
          cursor = NULL, incomplete = 0, status = 'running', error = NULL, partialReason = NULL,
          stockChecked = CASE WHEN sourceVersion = excluded.sourceVersion THEN stockChecked ELSE 0 END,
          sourceVersion = excluded.sourceVersion, batches = 0, inspectedCount = 0, expectedCount = NULL,
          progressUnit = NULL, missingCount = NULL, failureReason = NULL, retryAt = NULL
      `).run(supplierId, scanId, timestamp(), sourceVersion)
      db.prepare('DELETE FROM supplierCatalogueInspectedVariants WHERE supplierId = ?').run(
        supplierId
      )
      return { scanId, cursor: null }
    })
  }

  commitPage(
    supplierId: PegolottiLiveSupplierId,
    scanId: string,
    page: SupplierCataloguePage,
    accountKey?: string,
    checksStock?: boolean
  ): void {
    if (page.nextCursor !== null && Buffer.byteLength(page.nextCursor) > maxCursorBytes) {
      throw new Error('Pagination du catalogue trop volumineuse.')
    }
    this.withDatabase((db) =>
      commitSupplierCataloguePage(db, supplierId, scanId, page, accountKey, checksStock)
    )
    this.facets.delete(supplierId)
    if (page.nextCursor === null) {
      this.onSettled?.(supplierId)
    }
  }

  mark(
    supplierId: PegolottiLiveSupplierId,
    scanId: string,
    status: 'paused' | 'failed',
    error: string | null,
    diagnostic?: SupplierFailureDiagnostic
  ): void {
    const reason =
      diagnostic?.httpStatus === 429
        ? 'rate-limited'
        : (diagnostic?.catalogueReason ?? diagnostic?.code ?? null)
    const result = this.withDatabase((db) =>
      db
        .prepare(`
      UPDATE supplierCatalogueImports SET status = ?, error = ?, updatedAt = ?,
        failureReason = ?, retryAt = ?
      WHERE supplierId = ? AND scanId = ? AND status = 'running'
    `)
        .run(status, error, timestamp(), reason, diagnostic?.retryAt ?? null, supplierId, scanId)
    )
    if (Number(result.changes) > 0) {
      this.onSettled?.(supplierId)
    }
  }
}
