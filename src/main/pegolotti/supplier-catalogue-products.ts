import { randomUUID } from 'node:crypto'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiCatalogueFilters,
  PegolottiCataloguePage,
  PegolottiCatalogueProduct
} from '../../shared/pegolotti-catalogue'
import type Database from '../sqlite/sync-database'
import {
  commitCatalogueImportProgress,
  readCatalogueImportProgress,
  supplierCatalogueImportStatus
} from './supplier-catalogue-state'
import { foldCatalogueText } from './supplier-catalogue'
import type { SupplierAdapter, SupplierCataloguePage } from './supplier-adapter'
import { catalogueGtinWriter } from './supplier-catalogue-gtins'
import {
  normalizeCatalogueIdentity,
  readCatalogueIdentityRelations
} from './supplier-catalogue-identity'
import {
  readSupplierCatalogueFacets,
  readSupplierCataloguePage,
  readSupplierCatalogueProduct
} from './supplier-catalogue-query'
import type { SupplierFailureDiagnostic } from './supplier-failure-log'
import { isSupplierDispatchObservationForProduct } from './supplier-catalogue-live-offer'
import {
  canRefreshSupplierStock,
  readSupplierStockHistory,
  supplierStockWriter
} from './supplier-stock-history'
import {
  supplierCatalogueSourceStatus,
  supplierCatalogueSourceUrl
} from './supplier-catalogue-source-status'

export { initializeSupplierCatalogueProducts } from './supplier-catalogue-state'

const maxCursorBytes = 96 * 1024
const maxProductBytes = 64 * 1024
type CatalogueFacets = NonNullable<PegolottiCataloguePage['facets']>
function timestamp(): string {
  return new Date().toISOString()
}

function listingUrl(value: string | null | undefined): string | null | undefined {
  return value ? supplierCatalogueSourceUrl(value) : value
}

function searchable(product: PegolottiCatalogueProduct): string {
  return foldCatalogueText(
    [
      product.name,
      product.reference,
      product.brand,
      product.category,
      product.variant,
      product.packaging
    ]
      .filter(Boolean)
      .join(' ')
  )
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

  progress(supplierId: PegolottiLiveSupplierId, sourceVersion = 0) {
    return this.withDatabase((db) => {
      const count = db
        .prepare('SELECT count(*) AS total FROM supplierCatalogueProducts WHERE supplierId = ?')
        .get(supplierId)
      return {
        ...readCatalogueImportProgress(db, supplierId, sourceVersion),
        count: Number(count?.total ?? 0)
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
    const fresh: PegolottiCatalogueProduct = {
      ...previous,
      amountCents: observed.amountCents,
      taxBasis: observed.taxBasis,
      availability: observed.availability,
      stockEvidence: observed.stockEvidence,
      observedAt: observed.observedAt
    }
    return this.withDatabase((db) =>
      db
        .prepare(`UPDATE supplierCatalogueProducts SET document=?
        WHERE supplierId=? AND id=? AND json_extract(document, '$.observedAt')=? RETURNING id`)
        .get(JSON.stringify(fresh), previous.supplierId, previous.id, previous.observedAt)
        ? observed
        : null
    )
  }

  begin(
    supplierId: PegolottiLiveSupplierId,
    sourceVersion = 0
  ): { scanId: string; cursor: string | null } {
    return this.withDatabase((db) => {
      const old = db
        .prepare(
          'SELECT status, scanId, cursor, sourceVersion, progressUnit FROM supplierCatalogueImports WHERE supplierId = ?'
        )
        .get(supplierId)
      if (
        old?.sourceVersion === sourceVersion &&
        typeof old.cursor === 'string' &&
        (supplierId !== 'metro' || old.progressUnit === 'variants') &&
        ['running', 'paused', 'failed'].includes(String(old.status))
      ) {
        db.prepare(`
          UPDATE supplierCatalogueImports SET status = 'running', error = NULL, updatedAt = ?,
            failureReason = NULL, retryAt = NULL
          WHERE supplierId = ?
        `).run(timestamp(), supplierId)
        return { scanId: String(old.scanId), cursor: old.cursor }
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
    this.withDatabase((db) => {
      db.exec('BEGIN IMMEDIATE')
      try {
        const now = timestamp()
        const save = db.prepare(`
          INSERT INTO supplierCatalogueProducts(supplierId,id,scanId,label,keywords,document)
          VALUES (?,?,?,?,?,?) ON CONFLICT(supplierId,id) DO UPDATE
          SET scanId=excluded.scanId,label=excluded.label,keywords=excluded.keywords,document=excluded.document
        `)
        const saveGtins = catalogueGtinWriter(db)
        const saveStock = supplierStockWriter(db, supplierId, accountKey)
        let rejectedProducts = false
        for (const item of page.products) {
          const product: PegolottiCatalogueProduct = {
            ...item,
            supplierId,
            observedAt: now,
            identity: normalizeCatalogueIdentity(item.identity),
            sourceUrl: listingUrl(item.sourceUrl),
            imageUrl: listingUrl(item.imageUrl)
          }
          const document = JSON.stringify(product)
          if (
            !product.id ||
            product.id.length > 240 ||
            !product.name ||
            Buffer.byteLength(document) > maxProductBytes
          ) {
            rejectedProducts = true
            continue
          }
          save.run(
            supplierId,
            product.id,
            scanId,
            foldCatalogueText(product.name),
            searchable(product),
            document
          )
          saveGtins(product)
          saveStock(product, now)
        }
        commitCatalogueImportProgress(db, supplierId, scanId, page, rejectedProducts, now)
        if (checksStock && page.nextCursor === null) {
          db.prepare(
            'UPDATE supplierCatalogueImports SET stockChecked = 1 WHERE supplierId = ?'
          ).run(supplierId)
        }
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    })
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
