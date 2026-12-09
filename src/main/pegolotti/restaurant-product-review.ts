import { createHash } from 'node:crypto'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { BotRunSend } from '../bots/bot-run-turn-watch'
import type {
  PegolottiStoreReviewConclusion,
  PegolottiStoreReviewSearch
} from '../../shared/pegolotti-store-review'
import {
  acknowledgeProductReviewArticle,
  completeProductReviewArticle,
  dispatchProductReviewArticle,
  initializeRestaurantProductReviewWork,
  interruptProductReviewArticle,
  readProductReviewDelivery,
  readProductReviewProgress,
  recordProductReviewArticleRead,
  recordProductReviewSupplierSearch,
  synchronizeProductReviewArticles,
  type ProductReviewDelivery,
  type ProductReviewMaterial
} from './restaurant-product-review-work'
import type Database from '../sqlite/sync-database'
import type { SqliteRow } from '../sqlite/sqlite-statement'
import { catalogueProductGtins } from './supplier-catalogue-gtins'
import {
  orderCataloguePurchaseLineMaterial,
  orderCatalogueReferenceMaterial
} from './supplier-order-catalogue-material-evidence'
import { supplierOrderLineSchema } from './supplier-orders'

function catalogueReviewEvidence(db: Database, supplierId: string): string {
  const hash = createHash('sha256')
  for (const { id, document } of catalogueDocuments(db, supplierId)) {
    const product = JSON.parse(String(document)) as PegolottiCatalogueProduct
    hash.update(
      JSON.stringify(
        orderCatalogueReferenceMaterial({
          ...product,
          productId: String(id),
          gtins: catalogueProductGtins(product)
        })
      )
    )
  }
  return hash.digest('hex')
}

function catalogueDocuments(db: Database, supplierId: string) {
  return db
    .prepare(`SELECT id, document FROM supplierCatalogueProducts
    WHERE supplierId = ? AND json_valid(document) ORDER BY id`)
    .iterate(supplierId)
}

function catalogueProof(db: Database, supplierId: string): string {
  const hash = createHash('sha256')
  for (const row of catalogueDocuments(db, supplierId)) {
    hash.update(JSON.stringify(row))
  }
  return hash.digest('hex')
}

function purchaseMaterial(rows: readonly SqliteRow[]) {
  return rows.map(({ supplierId, id, invoiceId, lines }) => {
    const raw: unknown = typeof lines === 'string' ? JSON.parse(lines) : null
    const material = Array.isArray(raw)
      ? raw.flatMap((line) => {
          const parsed = supplierOrderLineSchema.safeParse(line)
          return parsed.success ? [orderCataloguePurchaseLineMaterial(parsed.data)] : []
        })
      : []
    return [supplierId, id ?? invoiceId, material]
  })
}

export function initializeRestaurantProductReview(db: Database): void {
  initializeRestaurantProductReviewWork(db)
  db.exec(`
    CREATE TABLE IF NOT EXISTS restaurantProductReviewDelivery (
      scope TEXT PRIMARY KEY,
      revision TEXT NOT NULL,
      sessionId TEXT,
      clientMessageId TEXT,
      fingerprint TEXT,
      materialRevision TEXT,
      proofRevision TEXT
    );
  `)
  const columns = db.prepare('PRAGMA table_info(restaurantProductReviewDelivery)').all()
  for (const column of [
    'sessionId',
    'clientMessageId',
    'fingerprint',
    'materialRevision',
    'proofRevision'
  ]) {
    if (!columns.some(({ name }) => name === column)) {
      db.exec(`ALTER TABLE restaurantProductReviewDelivery ADD COLUMN ${column} TEXT`)
    }
  }
}

function readRestaurantProductReview(
  db: Database,
  botId: string,
  suppliers: readonly PegolottiLiveSupplierId[],
  catalogueEvidence: (supplierId: string, scan: string) => string
): ProductReviewMaterial | null {
  if (!suppliers.length) {
    return null
  }
  const parameters = suppliers.map(() => '?').join(', ')
  const imports = db
    .prepare(`SELECT supplierId, scanId, status, batches FROM supplierCatalogueImports
      WHERE supplierId IN (${parameters}) ORDER BY supplierId`)
    .all(...suppliers)
  if (imports.some(({ status }) => status === 'running')) {
    return null
  }
  const catalogues = imports.filter(
    ({ status, batches }) => (status === 'complete' || status === 'partial') && Number(batches) > 0
  )
  const orders = db
    .prepare(`SELECT supplierId, id, linesJson AS lines FROM supplierOrders
      WHERE supplierId IN (${parameters}) AND detailsStatus = 'available' AND linesJson <> '[]'
      ORDER BY supplierId, id`)
    .all(...suppliers)
  const invoices = db
    .prepare(`SELECT supplierId, invoiceId, json_extract(result, '$.lines') AS lines FROM supplierInvoiceAnalyses
      WHERE supplierId IN (${parameters}) AND json_array_length(result, '$.lines') > 0
      ORDER BY supplierId, invoiceId`)
    .all(...suppliers)
  if (!catalogues.length || (!orders.length && !invoices.length)) {
    return null
  }
  const scope = JSON.stringify([3, botId, [...suppliers].sort()])
  const evidence = catalogues.map(({ supplierId, scanId, batches, status }) => [
    supplierId,
    status,
    catalogueEvidence(String(supplierId), JSON.stringify([scanId, batches]))
  ])
  const materialRevision = createHash('sha256')
    .update(JSON.stringify([purchaseMaterial(orders), purchaseMaterial(invoices), evidence]))
    .digest('hex')
  const complete = catalogues.map(({ supplierId }) => [
    supplierId,
    catalogueProof(db, String(supplierId))
  ])
  const proofRevision = createHash('sha256')
    .update(JSON.stringify([orders, invoices, complete]))
    .digest('hex')
  return { botId, scope, revision: materialRevision, materialRevision, proofRevision }
}

function writeRestaurantProductReview(
  db: Database,
  { scope, revision, materialRevision, proofRevision }: ProductReviewMaterial,
  receipt?: BotRunSend
): void {
  db.prepare(`
    INSERT INTO restaurantProductReviewDelivery
      (scope, revision, sessionId, clientMessageId, fingerprint, materialRevision, proofRevision)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(scope) DO UPDATE SET revision = excluded.revision, sessionId = excluded.sessionId,
      clientMessageId = excluded.clientMessageId, fingerprint = excluded.fingerprint,
      materialRevision = excluded.materialRevision, proofRevision = excluded.proofRevision
  `).run(
    scope,
    revision,
    receipt?.sessionId ?? null,
    receipt?.clientMessageId ?? null,
    receipt?.fingerprint ?? null,
    materialRevision,
    proofRevision
  )
}

export class RestaurantProductReview {
  private readonly catalogueEvidence = new Map<string, { scan: string; digest: string }>()

  constructor(
    private readonly withDatabase: <T>(work: (db: Database) => T) => T,
    private readonly withPurchases: <T>(work: (db: Database) => T) => T
  ) {}

  private withMaterial<T>(
    botId: string,
    suppliers: readonly PegolottiLiveSupplierId[],
    work: (db: Database, material: ProductReviewMaterial) => T
  ): T | null {
    return this.withPurchases((db) => {
      const material = readRestaurantProductReview(db, botId, suppliers, (supplierId, scan) => {
        const cached = this.catalogueEvidence.get(supplierId)
        if (cached?.scan === scan) {
          return cached.digest
        }
        const digest = catalogueReviewEvidence(db, supplierId)
        this.catalogueEvidence.set(supplierId, { scan, digest })
        return digest
      })
      if (!material) {
        return null
      }
      synchronizeProductReviewArticles(db, material, suppliers)
      return work(db, material)
    })
  }

  delivery(botId: string, suppliers: readonly PegolottiLiveSupplierId[]) {
    return this.withMaterial(botId, suppliers, readProductReviewDelivery)
  }

  progress(botId: string, suppliers: readonly PegolottiLiveSupplierId[]) {
    return this.withMaterial(botId, suppliers, readProductReviewProgress)
  }

  completeArticle(
    botId: string,
    suppliers: readonly PegolottiLiveSupplierId[],
    conclusion: PegolottiStoreReviewConclusion
  ): void {
    const completed = this.withMaterial(botId, suppliers, (db, material) => {
      completeProductReviewArticle(db, material, suppliers, conclusion)
      return true
    })
    if (!completed) {
      throw new Error('Les catalogues ne sont pas prêts pour conclure cette revue.')
    }
  }

  recordArticleRead(
    botId: string,
    suppliers: readonly PegolottiLiveSupplierId[],
    articleId: string
  ) {
    return this.withMaterial(botId, suppliers, (db, material) =>
      recordProductReviewArticleRead(db, material, articleId)
    )
  }

  recordSupplierSearch(
    botId: string,
    suppliers: readonly PegolottiLiveSupplierId[],
    search: PegolottiStoreReviewSearch
  ): void {
    if (suppliers.includes(search.supplierId)) {
      this.withMaterial(botId, suppliers, (db, material) =>
        recordProductReviewSupplierSearch(db, material, search)
      )
    }
  }

  acknowledge(delivery: ProductReviewDelivery): boolean {
    return this.withDatabase((db) => {
      if (!acknowledgeProductReviewArticle(db, delivery)) {
        return false
      }
      if (readProductReviewProgress(db, delivery).pending === 0) {
        writeRestaurantProductReview(db, delivery)
      }
      return true
    })
  }

  dispatched(delivery: ProductReviewDelivery, receipt: BotRunSend): void {
    this.withDatabase((db) => dispatchProductReviewArticle(db, delivery, receipt))
  }

  interrupted(
    delivery: ProductReviewDelivery,
    reason = 'La revue a terminé sans reçu métier pour cet article.'
  ): number {
    return this.withDatabase((db) => interruptProductReviewArticle(db, delivery, reason))
  }

  articles(suppliers: readonly PegolottiLiveSupplierId[], offset: number, limit: number) {
    if (!suppliers.length) {
      return []
    }
    const parameters = suppliers.map(() => '?').join(', ')
    return this.withPurchases((db) =>
      db
        .prepare(`SELECT article.id, article.name, article.unit FROM restaurantProducts AS article
        WHERE EXISTS (
          SELECT 1 FROM restaurantPurchaseProductKeys AS purchase
          WHERE purchase.productId = article.id AND purchase.supplierId IN (${parameters})
        )
        ORDER BY article.createdAt DESC, article.id LIMIT ? OFFSET ?`)
        .all(...suppliers, limit, offset)
    )
  }
}
