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
  readCatalogueImportActivity,
  readCatalogueImportProgress
} from './supplier-catalogue-state'
import type { SupplierAdapter, SupplierCataloguePage } from './supplier-adapter'
import { readCatalogueGraph } from './catalogue-graph'
import { readCatalogueIdentityRelations } from './supplier-catalogue-identity'
import {
  readSupplierCatalogueFacets,
  readSupplierCataloguePage,
  readSupplierCatalogueProduct,
  readSupplierCatalogueScanPage
} from './supplier-catalogue-query'
import type { SupplierFailureDiagnostic } from './supplier-failure-log'
import {
  assertSupplierCatalogueResume,
  type SupplierCatalogueStart
} from './supplier-catalogue-resume'
import { isSupplierDispatchObservationForProduct } from './supplier-catalogue-live-offer'
import {
  canRefreshSupplierStock,
  readSupplierStockHistory,
  supplierStockWriter
} from './supplier-stock-history'
import { supplierCatalogueSourceStatus } from './supplier-catalogue-source-status'
import {
  recordSupplierDispatchPrice,
  recordSupplierQuantityObservation,
  type SupplierQuantityObservation
} from './supplier-catalogue-portal-observations'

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
    return this.withDatabase((db) =>
      readCatalogueImportActivity(db, supplierId, adapter.catalogueSourceVersion ?? 0, importing)
    )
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

  readonly scanProducts = (
    supplierId: PegolottiLiveSupplierId,
    scanId: string,
    sourceVersion: number,
    accountKey: string,
    offset: number
  ) =>
    this.withDatabase((db) =>
      readSupplierCatalogueScanPage(db, supplierId, scanId, sourceVersion, accountKey, offset)
    )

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

  graph(supplierIds: readonly PegolottiLiveSupplierId[]) {
    return this.withDatabase((db) => readCatalogueGraph(db, supplierIds))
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

  recordQuantityObservation(
    supplierId: PegolottiLiveSupplierId,
    productId: string,
    observed: SupplierQuantityObservation
  ): boolean {
    return this.withDatabase((db) =>
      recordSupplierQuantityObservation(db, supplierId, productId, observed)
    )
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
    return this.withDatabase((db) => recordSupplierDispatchPrice(db, previous, observed))
  }

  // A running reading keeps the interruption marker, so one cut short by quitting the app resumes.
  begin(
    supplierId: PegolottiLiveSupplierId,
    sourceVersion = 0,
    { resume, runId }: SupplierCatalogueStart = {}
  ): { scanId: string; cursor: string | null } {
    return this.withDatabase((db) => {
      const old = db
        .prepare(
          'SELECT status, scanId, cursor, sourceVersion, progressUnit FROM supplierCatalogueImports WHERE supplierId = ?'
        )
        .get(supplierId)
      assertSupplierCatalogueResume(db, supplierId, sourceVersion, resume)
      if (
        old?.sourceVersion === sourceVersion &&
        (typeof old.cursor === 'string' || resume) &&
        ['running', 'paused', 'failed'].includes(String(old.status))
      ) {
        db.prepare(`
          UPDATE supplierCatalogueImports SET status = 'running', error = NULL, updatedAt = ?,
            interruptedResumes = iif(? AND failureReason = 'interrupted', interruptedResumes + 1, 0),
            failureReason = 'interrupted', retryAt = NULL, runId = COALESCE(?, runId)
          WHERE supplierId = ?
        `).run(timestamp(), Number(Boolean(resume)), runId ?? null, supplierId)
        return {
          scanId: String(old.scanId),
          cursor: typeof old.cursor === 'string' ? old.cursor : null
        }
      }
      const scanId = randomUUID()
      db.prepare(`
        INSERT INTO supplierCatalogueImports
          (supplierId, scanId, status, updatedAt, sourceVersion, runId, failureReason)
        VALUES (?, ?, 'running', ?, ?, ?, 'interrupted')
        ON CONFLICT(supplierId) DO UPDATE SET scanId = excluded.scanId, updatedAt = excluded.updatedAt,
          runId = excluded.runId,
          cursor = NULL, incomplete = 0, status = 'running', error = NULL, partialReason = NULL,
          stockChecked = CASE WHEN sourceVersion = excluded.sourceVersion THEN stockChecked ELSE 0 END,
          sourceVersion = excluded.sourceVersion, batches = 0, inspectedCount = 0, expectedCount = NULL,
          progressUnit = NULL, missingCount = NULL, failureReason = 'interrupted', retryAt = NULL,
          interruptedResumes = 0
      `).run(supplierId, scanId, timestamp(), sourceVersion, runId ?? null)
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
    capabilities?: Parameters<typeof commitSupplierCataloguePage>[5]
  ): void {
    if (page.nextCursor !== null && Buffer.byteLength(page.nextCursor) > maxCursorBytes) {
      throw new Error('Pagination du catalogue trop volumineuse.')
    }
    this.withDatabase((db) =>
      commitSupplierCataloguePage(db, supplierId, scanId, page, accountKey, capabilities)
    )
    this.facets.delete(supplierId)
    if (page.nextCursor === null) {
      this.onSettled?.(supplierId)
    }
  }

  mark(
    supplierId: PegolottiLiveSupplierId,
    scanId: string,
    status: 'paused' | 'interrupted' | 'failed',
    error: string | null,
    diagnostic?: SupplierFailureDiagnostic
  ): void {
    const saved = status === 'interrupted' ? 'paused' : status
    const reason =
      saved !== status
        ? status
        : diagnostic?.httpStatus === 429
          ? 'rate-limited'
          : (diagnostic?.catalogueReason ?? diagnostic?.code ?? null)
    const result = this.withDatabase((db) =>
      db
        .prepare(`
      UPDATE supplierCatalogueImports SET status = ?, error = ?, updatedAt = ?,
        failureReason = ?, retryAt = ?
      WHERE supplierId = ? AND scanId = ? AND status = 'running'
    `)
        .run(saved, error, timestamp(), reason, diagnostic?.retryAt ?? null, supplierId, scanId)
    )
    if (Number(result.changes) > 0) {
      this.onSettled?.(supplierId)
    }
  }
}
