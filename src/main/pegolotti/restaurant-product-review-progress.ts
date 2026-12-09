import type { PegolottiStoreReviewProgress } from '../../shared/pegolotti-store-review'
import type Database from '../sqlite/sync-database'
import type { ProductReviewMaterial } from './restaurant-product-review-work'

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
  const active = rows.find(
    (row) =>
      row.assigned === 1 &&
      row.completedAt === null &&
      typeof row.sessionId === 'string' &&
      typeof row.clientMessageId === 'string'
  )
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
    activeArticleId: active ? String(active.productId) : null,
    items
  }
}
