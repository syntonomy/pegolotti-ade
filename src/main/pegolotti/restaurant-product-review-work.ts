import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiStoreReviewConclusion,
  PegolottiStoreReviewProgress,
  PegolottiStoreReviewSearch
} from '../../shared/pegolotti-store-review'
import type { BotRunSend } from '../bots/bot-run-turn-watch'
import type Database from '../sqlite/sync-database'
import {
  assertProductReviewSearchCoverage,
  productReviewSearchCoverage,
  readProductReviewSearches,
  recordProductReviewSearchPage
} from './restaurant-product-review-searches'

export type ProductReviewMaterial = {
  botId: string
  scope: string
  revision: string
  materialRevision: string
  proofRevision: string
}

export type ProductReviewDelivery = ProductReviewMaterial & {
  article: { id: string; name: string; unit: string }
  notBefore: number
  receipt?: BotRunSend
}

export function initializeRestaurantProductReviewWork(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS restaurantProductReviewArticles (
    scope TEXT NOT NULL, productId TEXT NOT NULL, revision TEXT NOT NULL,
    outcome TEXT, summary TEXT, examinedSuppliers TEXT, completedAt TEXT,
    articleReadAt TEXT, searches TEXT NOT NULL DEFAULT '[]',
    attempts INTEGER NOT NULL DEFAULT 0, retryAt INTEGER NOT NULL DEFAULT 0, lastError TEXT,
    assigned INTEGER NOT NULL DEFAULT 0,
    sessionId TEXT, clientMessageId TEXT, fingerprint TEXT,
    PRIMARY KEY (scope, productId)
  )`)
  if (
    !db
      .prepare('PRAGMA table_info(restaurantProductReviewArticles)')
      .all()
      .some(({ name }) => name === 'searches')
  ) {
    db.exec(
      "ALTER TABLE restaurantProductReviewArticles ADD COLUMN searches TEXT NOT NULL DEFAULT '[]'"
    )
  }
}

export function synchronizeProductReviewArticles(
  db: Database,
  material: ProductReviewMaterial,
  suppliers: readonly PegolottiLiveSupplierId[]
): void {
  db.prepare(`INSERT INTO restaurantProductReviewArticles(scope, productId, revision)
    SELECT ?, article.id, ? FROM restaurantProducts AS article
    WHERE article.mergedInto IS NULL AND EXISTS (
      SELECT 1 FROM restaurantPurchaseProductKeys AS purchase
      WHERE purchase.productId = article.id AND purchase.supplierId IN (SELECT value FROM json_each(?))
    )
    ON CONFLICT(scope, productId) DO UPDATE SET revision = excluded.revision,
      outcome = NULL, summary = NULL, examinedSuppliers = NULL, completedAt = NULL,
      articleReadAt = NULL, searches = '[]',
      attempts = 0, retryAt = 0, lastError = NULL, assigned = 0,
      sessionId = NULL, clientMessageId = NULL, fingerprint = NULL
    WHERE restaurantProductReviewArticles.revision <> excluded.revision`).run(
    material.scope,
    material.revision,
    JSON.stringify(suppliers)
  )
  db.prepare(`DELETE FROM restaurantProductReviewArticles WHERE scope = ? AND (
    revision <> ? OR NOT EXISTS (
      SELECT 1 FROM restaurantProducts AS article WHERE article.id = productId AND article.mergedInto IS NULL
        AND EXISTS (SELECT 1 FROM restaurantPurchaseProductKeys AS purchase
          WHERE purchase.productId = article.id AND purchase.supplierId IN (SELECT value FROM json_each(?)))
    ))`).run(material.scope, material.revision, JSON.stringify(suppliers))
}

export function readProductReviewDelivery(
  db: Database,
  material: ProductReviewMaterial
): ProductReviewDelivery | null {
  const row = db
    .prepare(`SELECT work.*, article.name, article.unit
    FROM restaurantProductReviewArticles AS work
    JOIN restaurantProducts AS article ON article.id = work.productId
    WHERE work.scope = ? AND work.revision = ? AND work.completedAt IS NULL
    ORDER BY work.retryAt, article.createdAt, article.id LIMIT 1`)
    .get(material.scope, material.revision)
  if (!row) {
    return null
  }
  db.prepare(`UPDATE restaurantProductReviewArticles SET assigned = 1
    WHERE scope = ? AND revision = ? AND productId = ?`).run(
    material.scope,
    material.revision,
    row.productId
  )
  const { sessionId, clientMessageId, fingerprint } = row
  return {
    ...material,
    article: { id: String(row.productId), name: String(row.name), unit: String(row.unit) },
    notBefore: Number(row.retryAt),
    ...(typeof sessionId === 'string' &&
    typeof clientMessageId === 'string' &&
    typeof fingerprint === 'string'
      ? { receipt: { sessionId, clientMessageId, fingerprint } }
      : {})
  }
}

export function dispatchProductReviewArticle(
  db: Database,
  delivery: ProductReviewDelivery,
  receipt: BotRunSend
): void {
  db.prepare(`UPDATE restaurantProductReviewArticles
    SET sessionId = ?, clientMessageId = ?, fingerprint = ?
    WHERE scope = ? AND revision = ? AND productId = ? AND completedAt IS NULL`).run(
    receipt.sessionId,
    receipt.clientMessageId,
    receipt.fingerprint,
    delivery.scope,
    delivery.revision,
    delivery.article.id
  )
}

export function completeProductReviewArticle(
  db: Database,
  material: ProductReviewMaterial,
  suppliers: readonly PegolottiLiveSupplierId[],
  conclusion: PegolottiStoreReviewConclusion
): void {
  const examined = [...new Set(conclusion.examinedSuppliers)].sort()
  if (
    conclusion.revision !== material.revision ||
    JSON.stringify(examined) !== JSON.stringify([...suppliers].sort()) ||
    !conclusion.summary.trim()
  ) {
    throw new Error(
      'Relis la révision courante et examine tous les fournisseurs avant de conclure cet article.'
    )
  }
  const proof = db
    .prepare(`SELECT articleReadAt, searches FROM restaurantProductReviewArticles
    WHERE scope = ? AND revision = ? AND productId = ?`)
    .get(material.scope, material.revision, conclusion.articleId)
  const searches = productReviewSearchCoverage(readProductReviewSearches(proof?.searches))
  if (
    !proof?.articleReadAt ||
    suppliers.some((supplier) => !searches.some((search) => search.supplierId === supplier))
  ) {
    throw new Error(
      'La lecture de cet article et une recherche réussie chez chaque fournisseur doivent précéder sa conclusion.'
    )
  }
  assertProductReviewSearchCoverage(searches, conclusion)
  const result = db
    .prepare(`UPDATE restaurantProductReviewArticles
    SET outcome = ?, summary = ?, examinedSuppliers = ?, completedAt = ?, lastError = NULL, retryAt = 0
    WHERE scope = ? AND revision = ? AND productId = ? AND assigned = 1`)
    .run(
      conclusion.outcome,
      [conclusion.summary.trim(), conclusion.incompleteReason?.trim()].filter(Boolean).join('\n'),
      JSON.stringify(examined),
      new Date().toISOString(),
      material.scope,
      material.revision,
      conclusion.articleId
    )
  if (!result.changes) {
    throw new Error('Cet article ne correspond plus à une revue distribuée dans cette révision.')
  }
}

export function recordProductReviewArticleRead(
  db: Database,
  material: ProductReviewMaterial,
  articleId: string
) {
  db.prepare(`UPDATE restaurantProductReviewArticles SET articleReadAt = ?
    WHERE scope = ? AND revision = ? AND productId = ? AND assigned = 1 AND completedAt IS NULL`).run(
    new Date().toISOString(),
    material.scope,
    material.revision,
    articleId
  )
  const row = db
    .prepare(`SELECT searches FROM restaurantProductReviewArticles
    WHERE scope = ? AND revision = ? AND productId = ? AND assigned = 1 AND completedAt IS NULL`)
    .get(material.scope, material.revision, articleId)
  return row
    ? {
        revision: material.revision,
        searches: productReviewSearchCoverage(readProductReviewSearches(row.searches))
      }
    : null
}

export function recordProductReviewSupplierSearch(
  db: Database,
  material: ProductReviewMaterial,
  search: PegolottiStoreReviewSearch
): void {
  const rows = db
    .prepare(`SELECT productId, searches FROM restaurantProductReviewArticles
    WHERE scope = ? AND revision = ? AND articleReadAt IS NOT NULL AND assigned = 1 AND completedAt IS NULL`)
    .all(material.scope, material.revision)
  const save = db.prepare(`UPDATE restaurantProductReviewArticles SET searches = ?
    WHERE scope = ? AND revision = ? AND productId = ? AND assigned = 1 AND completedAt IS NULL`)
  for (const row of rows) {
    save.run(
      JSON.stringify(
        recordProductReviewSearchPage(readProductReviewSearches(row.searches), search)
      ),
      material.scope,
      material.revision,
      row.productId
    )
  }
}

export function acknowledgeProductReviewArticle(
  db: Database,
  delivery: ProductReviewDelivery
): boolean {
  const result = db
    .prepare(`UPDATE restaurantProductReviewArticles
    SET sessionId = NULL, clientMessageId = NULL, fingerprint = NULL, assigned = 0
    WHERE scope = ? AND revision = ? AND productId = ? AND completedAt IS NOT NULL`)
    .run(delivery.scope, delivery.revision, delivery.article.id)
  return result.changes > 0
}

export function interruptProductReviewArticle(
  db: Database,
  delivery: ProductReviewDelivery,
  error: string
): number {
  const row = db
    .prepare(`SELECT attempts FROM restaurantProductReviewArticles
    WHERE scope = ? AND revision = ? AND productId = ? AND completedAt IS NULL`)
    .get(delivery.scope, delivery.revision, delivery.article.id)
  if (!row) {
    return 0
  }
  const attempts = Number(row.attempts) + 1
  const retryAt = Date.now() + Math.min(900_000, 60_000 * 2 ** Math.min(attempts - 1, 4))
  db.prepare(`UPDATE restaurantProductReviewArticles
    SET attempts = ?, retryAt = ?, lastError = ?, sessionId = NULL, clientMessageId = NULL, fingerprint = NULL, assigned = 0
    WHERE scope = ? AND revision = ? AND productId = ? AND completedAt IS NULL`).run(
    attempts,
    retryAt,
    error.slice(0, 1000),
    delivery.scope,
    delivery.revision,
    delivery.article.id
  )
  return retryAt
}

export function readProductReviewProgress(
  db: Database,
  material: ProductReviewMaterial
): PegolottiStoreReviewProgress {
  const rows = db
    .prepare(`SELECT work.*, article.name
    FROM restaurantProductReviewArticles AS work JOIN restaurantProducts AS article ON article.id = work.productId
    WHERE work.scope = ? AND work.revision = ? ORDER BY article.name, article.id`)
    .all(material.scope, material.revision)
  const items: PegolottiStoreReviewProgress['items'] = rows.map((row) => ({
    articleId: String(row.productId),
    name: String(row.name),
    status:
      row.outcome === 'reviewed' || row.outcome === 'no-match' || row.outcome === 'needs-review'
        ? row.outcome
        : 'pending',
    attempts: Number(row.attempts),
    lastError: typeof row.lastError === 'string' ? row.lastError : null,
    retryAt: Number(row.retryAt) > 0 ? Number(row.retryAt) : null,
    summary: typeof row.summary === 'string' ? row.summary : null
  }))
  const completed = rows.filter((row) => row.completedAt !== null).length
  const retries = items.flatMap((item) =>
    item.status === 'pending' && item.retryAt !== null ? [item.retryAt] : []
  )
  return {
    botId: material.botId,
    revision: material.revision,
    total: items.length,
    completed,
    pending: items.length - completed,
    retrying: retries.length,
    nextRetryAt: retries.length ? Math.min(...retries) : null,
    items
  }
}
