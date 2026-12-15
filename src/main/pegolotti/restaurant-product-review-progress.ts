import type { PegolottiStoreReviewProgress } from '../../shared/pegolotti-store-review'
import type Database from '../sqlite/sync-database'
import type { ProductReviewMaterial } from './restaurant-product-review-work'
import { readLocalReviewGraph } from './restaurant-product-local-candidates'

export function readProductReviewProgress(
  db: Database,
  material: ProductReviewMaterial
): PegolottiStoreReviewProgress {
  const local = readLocalReviewGraph(db, material.scope, material.localSuppliers)
  const rows = db
    .prepare(`SELECT work.*, article.name, EXISTS (SELECT 1 FROM restaurantPurchaseProductKeys purchase
      WHERE purchase.productId = article.id AND purchase.supplierId IN (SELECT value FROM json_each(?))) AS catalogueEligible
    FROM restaurantProductReviewArticles AS work JOIN restaurantProducts AS article ON article.id = work.productId
    WHERE work.scope = ? AND work.revision = ? AND (article.mergedInto IS NULL OR (work.assigned = 1 AND work.phase = 'local-duplicates')) ORDER BY article.name, article.id`)
    .all(JSON.stringify(material.suppliers), material.scope, material.revision)
  const items: PegolottiStoreReviewProgress['items'] = rows.map((row) => ({
    articleId: String(row.productId),
    name: String(row.name),
    status: local.assignments.has(String(row.productId))
      ? 'pending'
      : row.completedAt != null &&
          (row.outcome === 'reviewed' ||
            row.outcome === 'no-match' ||
            row.outcome === 'needs-review')
        ? row.outcome
        : row.catalogueEligible !== 1
          ? 'not-compared'
          : 'pending',
    attempts: Number(row.attempts),
    lastError: typeof row.lastError === 'string' ? row.lastError : null,
    retryAt: Number(row.retryAt) > 0 ? Number(row.retryAt) : null,
    summary: typeof row.summary === 'string' ? row.summary : null
  }))
  const completed = items.filter((item) => item.status !== 'pending').length
  const count = (status: (typeof items)[number]['status']) =>
    items.filter((item) => item.status === status).length
  const active = rows.find(
    (row) =>
      row.assigned === 1 &&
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
    outcomes: {
      settled: count('reviewed'),
      noMatch: count('no-match'),
      waitingForYou: count('needs-review'),
      notCompared: count('not-compared')
    },
    retrying: retries.length,
    nextRetryAt: retries.length ? Math.min(...retries) : null,
    activeArticleId: active ? String(active.productId) : null,
    ...((active?.phase === 'local-duplicates' || (!active && local.progress.pending > 0)) && {
      phase: 'local-duplicates' as const
    }),
    local: local.progress,
    items
  }
}
