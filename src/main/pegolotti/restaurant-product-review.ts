import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { BotRunSend } from '../bots/bot-run-turn-watch'
import type {
  PegolottiStoreReviewConclusion,
  PegolottiStoreReviewSearch,
  PegolottiStoreArticleReviewContext
} from '../../shared/pegolotti-store-review'
import {
  acknowledgeProductReviewArticle,
  dispatchProductReviewArticle,
  initializeRestaurantProductReviewWork,
  interruptProductReviewArticle,
  readProductReviewDelivery,
  recordProductReviewArticleRead,
  recordProductReviewSupplierSearch,
  recordProductReviewPublication,
  synchronizeProductReviewArticles,
  type ProductReviewDelivery,
  type ProductReviewMaterial
} from './restaurant-product-review-work'
import type Database from '../sqlite/sync-database'
import { readProductReviewProgress } from './restaurant-product-review-progress'
import { completeProductReviewArticle } from './restaurant-product-review-conclusion'
import { hasProductReviewResult } from './restaurant-product-local-review'
import {
  catalogueReviewEvidence,
  readRestaurantProductReview,
  readProductReviewCataloguedSuppliers,
  readProductReviewHistoricalSuppliers
} from './restaurant-product-review-material'
import { readRestaurantStoreSearchSettings } from './restaurant-store-search-settings'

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

export class RestaurantProductReview {
  private readonly catalogueEvidence = new Map<string, { scan: string; digest: string }>()

  constructor(
    private readonly withDatabase: <T>(work: (db: Database) => T) => T,
    private readonly withPurchases: <T>(work: (db: Database) => T) => T,
    private readonly archivedSupplierIds: () => readonly PegolottiLiveSupplierId[] = () => []
  ) {}

  private withMaterial<T>(
    botId: string,
    suppliers: readonly PegolottiLiveSupplierId[],
    work: (db: Database, material: ProductReviewMaterial) => T,
    catalogueSuppliers: readonly PegolottiLiveSupplierId[] = suppliers
  ): T | null {
    return this.withPurchases((db) => {
      const material = readRestaurantProductReview(
        db,
        botId,
        suppliers,
        (supplierId, scan) => {
          const cached = this.catalogueEvidence.get(supplierId)
          if (cached?.scan === scan) {
            return cached.digest
          }
          const digest = catalogueReviewEvidence(db, supplierId)
          this.catalogueEvidence.set(supplierId, { scan, digest })
          return digest
        },
        catalogueSuppliers
      )
      if (!material) {
        return null
      }
      synchronizeProductReviewArticles(db, material, suppliers)
      return work(db, material)
    })
  }

  historicalSuppliers() {
    return this.withDatabase(readProductReviewHistoricalSuppliers)
  }

  cataloguedSuppliers() {
    return this.withDatabase((db) => {
      const catalogued = readProductReviewCataloguedSuppliers(db)
      if (readRestaurantStoreSearchSettings(db).archivedCatalogues) {
        return catalogued
      }
      const archived = this.archivedSupplierIds()
      return catalogued.filter((id) => !archived.includes(id))
    })
  }

  delivery(
    botId: string,
    suppliers: readonly PegolottiLiveSupplierId[],
    catalogueSuppliers = suppliers
  ) {
    return this.withMaterial(botId, suppliers, readProductReviewDelivery, catalogueSuppliers)
  }

  progress(
    botId: string,
    suppliers: readonly PegolottiLiveSupplierId[],
    catalogueSuppliers = suppliers
  ) {
    return this.withMaterial(botId, suppliers, readProductReviewProgress, catalogueSuppliers)
  }

  completeArticle(
    botId: string,
    suppliers: readonly PegolottiLiveSupplierId[],
    conclusion: PegolottiStoreReviewConclusion,
    catalogueSuppliers = suppliers
  ) {
    const completed = this.withMaterial(
      botId,
      suppliers,
      (db, material) => completeProductReviewArticle(db, material, catalogueSuppliers, conclusion),
      catalogueSuppliers
    )
    if (!completed) {
      throw new Error('Les catalogues ne sont pas prêts pour conclure cette revue.')
    }
    return completed
  }

  recordArticleRead(
    botId: string,
    suppliers: readonly PegolottiLiveSupplierId[],
    articleId: string,
    context?: PegolottiStoreArticleReviewContext,
    catalogueSuppliers = suppliers
  ) {
    return this.withMaterial(
      botId,
      suppliers,
      (db, material) => recordProductReviewArticleRead(db, material, articleId, context),
      catalogueSuppliers
    )
  }

  recordSupplierSearch(
    botId: string,
    suppliers: readonly PegolottiLiveSupplierId[],
    search: PegolottiStoreReviewSearch,
    catalogueSuppliers = suppliers
  ): void {
    if (catalogueSuppliers.includes(search.supplierId)) {
      this.withMaterial(
        botId,
        suppliers,
        (db, material) => recordProductReviewSupplierSearch(db, material, search),
        catalogueSuppliers
      )
    }
  }

  recordPublicationResult(
    botId: string,
    suppliers: readonly PegolottiLiveSupplierId[],
    articleId: string,
    error: string | null,
    catalogueSuppliers = suppliers
  ): void {
    this.withMaterial(
      botId,
      suppliers,
      (db, material) => recordProductReviewPublication(db, material, articleId, error),
      catalogueSuppliers
    )
  }

  acknowledge(delivery: ProductReviewDelivery): boolean {
    return this.withDatabase((db) => acknowledgeProductReviewArticle(db, delivery))
  }

  hasResult(delivery: ProductReviewDelivery): boolean {
    return this.withDatabase((db) => hasProductReviewResult(db, delivery))
  }

  dispatched(delivery: ProductReviewDelivery, receipt: BotRunSend): void {
    this.withDatabase((db) => dispatchProductReviewArticle(db, delivery, receipt))
  }

  interrupted(
    delivery: ProductReviewDelivery,
    reason: string | null = 'La revue a terminé sans reçu métier pour cet article.'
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
