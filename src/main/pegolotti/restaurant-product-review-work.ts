import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiStoreReviewSearch,
  PegolottiStoreArticleReviewContext
} from '../../shared/pegolotti-store-review'
import type { BotRunSend } from '../bots/bot-run-turn-watch'
import type Database from '../sqlite/sync-database'
export { initializeRestaurantProductReviewWork } from './restaurant-product-review-schema'
import { readLocalReviewGraph, readLocalAssignment } from './restaurant-product-local-candidates'
import {
  hasProductReviewResult,
  readLocalReviewArticle,
  recordLocalReviewPublication
} from './restaurant-product-local-review'
import {
  productReviewSearchCoverage,
  readProductReviewSearches,
  recordProductReviewSearchPage
} from './restaurant-product-review-searches'

import {
  adoptEarlierProductReviewConclusions,
  keptProductReviewConclusion,
  productReviewArticleEvidence as articleEvidence,
  previouslyExaminedProductReviewSuppliers,
  reopenProductReviewsForNewSuppliers,
  sameProductReviewEvidence
} from './restaurant-product-review-continuity'

export type ProductReviewMaterial = {
  botId: string
  scope: string
  revision: string
  materialRevision: string
  proofRevision: string
  suppliers: readonly PegolottiLiveSupplierId[]
  localSuppliers: readonly PegolottiLiveSupplierId[]
  catalogueReady: boolean
}

export type ProductReviewDelivery = ProductReviewMaterial & {
  article: { id: string; name: string; unit: string }
  relatedArticleIds?: string[]
  phase?: 'local-duplicates'
  localRevision?: string
  /** Catalogue suppliers still to search when the article was already examined at the others. */
  remainingSuppliers?: PegolottiLiveSupplierId[]
  notBefore: number
  receipt?: BotRunSend
}

export function synchronizeProductReviewArticles(
  db: Database,
  material: ProductReviewMaterial,
  suppliers: readonly PegolottiLiveSupplierId[]
): void {
  const graph = readLocalReviewGraph(db, material.scope, material.localSuppliers)
  const participants = JSON.stringify(graph.articleIds)
  // A conclusion survives a new global revision while the article's own evidence stays the same.
  const kept = keptProductReviewConclusion('restaurantProductReviewArticles', 'excluded.evidence')
  const same = sameProductReviewEvidence('restaurantProductReviewArticles', 'excluded.evidence')
  db.prepare(`INSERT INTO restaurantProductReviewArticles(scope, productId, revision, evidence)
    SELECT ?, article.id, ?, ${articleEvidence} FROM restaurantProducts AS article
    WHERE article.mergedInto IS NULL AND (article.id IN (SELECT value FROM json_each(?))
      OR EXISTS (SELECT 1 FROM restaurantProductReviewArticles previous WHERE previous.scope = ?
        AND previous.productId = article.id AND previous.localReceipt IS NOT NULL))
    ON CONFLICT(scope, productId) DO UPDATE SET revision = excluded.revision,
      evidence = excluded.evidence,
      outcome = CASE WHEN ${kept} OR (completedAt IS NULL AND ${same}) THEN outcome END,
      summary = CASE WHEN ${kept} OR (completedAt IS NULL AND ${same}) THEN summary END,
      examinedSuppliers = CASE WHEN ${kept} OR (completedAt IS NULL AND ${same}) THEN examinedSuppliers END,
      completedAt = CASE WHEN ${kept} THEN completedAt END,
      articleReadAt = NULL, searches = '[]',
      attempts = 0, retryAt = 0, lastError = NULL, assigned = 0, publicationError = NULL,
      phase = NULL, localAssignment = NULL, localReads = '[]', localReadFacts = '{}', localPublicationErrors = '{}',
      sessionId = NULL, clientMessageId = NULL, fingerprint = NULL
    WHERE restaurantProductReviewArticles.revision <> excluded.revision`).run(
    material.scope,
    material.revision,
    participants,
    material.scope
  )
  adoptEarlierProductReviewConclusions(db, material)
  reopenProductReviewsForNewSuppliers(db, material)
  db.prepare(`DELETE FROM restaurantProductReviewArticles WHERE scope = ? AND (
    revision <> ? OR (productId NOT IN (SELECT value FROM json_each(?))
      AND NOT (coalesce(phase, '') = 'local-duplicates' AND assigned = 1)
      AND NOT EXISTS (SELECT 1 FROM restaurantProducts AS article WHERE article.id = productId
        AND article.mergedInto IS NULL AND (localReceipt IS NOT NULL OR EXISTS (SELECT 1 FROM restaurantPurchaseProductKeys AS purchase
          WHERE purchase.productId = article.id AND purchase.supplierId IN (SELECT value FROM json_each(?))))))
    )`).run(material.scope, material.revision, participants, JSON.stringify(suppliers))
}

export function readProductReviewDelivery(
  db: Database,
  material: ProductReviewMaterial
): ProductReviewDelivery | null {
  const graph = readLocalReviewGraph(db, material.scope, material.localSuppliers)
  const priorities = Object.fromEntries(
    [...graph.assignments].map(([id, assignment]) => [id, assignment.relatedArticleIds.length])
  )
  const row = db
    .prepare(`SELECT work.*, article.name, article.unit
    FROM restaurantProductReviewArticles AS work
    JOIN restaurantProducts AS article ON article.id = work.productId
    WHERE work.scope = ? AND work.revision = ? AND (
      (work.assigned = 1 AND work.sessionId IS NOT NULL AND work.clientMessageId IS NOT NULL)
      OR work.productId IN (SELECT key FROM json_each(?)) OR (? = 0 AND ? = 1 AND work.completedAt IS NULL AND article.mergedInto IS NULL AND EXISTS
        (SELECT 1 FROM restaurantPurchaseProductKeys purchase WHERE purchase.productId = work.productId AND purchase.supplierId IN (SELECT value FROM json_each(?)))))
    ORDER BY (work.assigned = 1 AND work.sessionId IS NOT NULL AND work.clientMessageId IS NOT NULL) DESC,
      CASE WHEN work.retryAt <= ? THEN 0 ELSE 1 END,
      CASE WHEN work.retryAt > ? THEN work.retryAt ELSE 0 END,
      coalesce((SELECT value FROM json_each(?) WHERE key = work.productId), 0) DESC,
      article.createdAt, article.id LIMIT 1`)
    .get(
      material.scope,
      material.revision,
      JSON.stringify(priorities),
      graph.progress.pending,
      Number(material.catalogueReady),
      JSON.stringify(material.suppliers),
      Date.now(),
      Date.now(),
      JSON.stringify(priorities)
    )
  if (!row) {
    return null
  }
  const assignment =
    row.phase === 'local-duplicates' && row.clientMessageId
      ? readLocalAssignment(row.localAssignment)
      : graph.assignments.get(String(row.productId))
  db.prepare(`UPDATE restaurantProductReviewArticles SET assigned = 1, phase = ?, localAssignment = ?,
    localReads = CASE WHEN localAssignment IS ? THEN localReads ELSE '[]' END,
    localReadFacts = CASE WHEN localAssignment IS ? THEN localReadFacts ELSE '{}' END
    WHERE scope = ? AND revision = ? AND productId = ?`).run(
    assignment ? 'local-duplicates' : null,
    assignment ? JSON.stringify(assignment) : null,
    assignment ? JSON.stringify(assignment) : null,
    assignment ? JSON.stringify(assignment) : null,
    material.scope,
    material.revision,
    row.productId
  )
  const { sessionId, clientMessageId, fingerprint } = row
  const relatedArticleIds = assignment?.relatedArticleIds
  const examined = previouslyExaminedProductReviewSuppliers(
    row.examinedSuppliers,
    material.suppliers
  )
  const remainingSuppliers = material.suppliers.filter((id) => !examined.includes(id))
  return {
    ...material,
    article: { id: String(row.productId), name: String(row.name), unit: String(row.unit) },
    ...(relatedArticleIds?.length && { relatedArticleIds }),
    ...(!assignment && examined.length > 0 && { remainingSuppliers }),
    ...(assignment && { phase: 'local-duplicates' as const, localRevision: assignment.revision }),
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
    WHERE scope = ? AND revision = ? AND productId = ? AND (completedAt IS NULL OR phase = 'local-duplicates')`).run(
    receipt.sessionId,
    receipt.clientMessageId,
    receipt.fingerprint,
    delivery.scope,
    delivery.revision,
    delivery.article.id
  )
}

export function recordProductReviewPublication(
  db: Database,
  material: ProductReviewMaterial,
  articleId: string,
  error: string | null
): void {
  db.prepare(`UPDATE restaurantProductReviewArticles SET publicationError = ?, lastError = ?
    WHERE scope = ? AND revision = ? AND productId = ? AND assigned = 1 AND phase IS NULL AND completedAt IS NULL`).run(
    error?.slice(0, 1000) ?? null,
    error?.slice(0, 1000) ?? null,
    material.scope,
    material.revision,
    articleId
  )
  recordLocalReviewPublication(db, material, articleId, error)
}

export function recordProductReviewArticleRead(
  db: Database,
  material: ProductReviewMaterial,
  articleId: string,
  context?: PegolottiStoreArticleReviewContext
) {
  const local = readLocalReviewArticle(db, material, articleId, context)
  if (local) {
    return local
  }
  db.prepare(`UPDATE restaurantProductReviewArticles SET articleReadAt = ?
    WHERE scope = ? AND revision = ? AND productId = ? AND assigned = 1 AND completedAt IS NULL`).run(
    new Date().toISOString(),
    material.scope,
    material.revision,
    articleId
  )
  const row = db
    .prepare(`SELECT assigned, searches, publicationError FROM restaurantProductReviewArticles
    WHERE scope = ? AND revision = ? AND productId = ?`)
    .get(material.scope, material.revision, articleId)
  return {
    revision: material.revision,
    publicationError: typeof row?.publicationError === 'string' ? row.publicationError : null,
    searches: productReviewSearchCoverage(readProductReviewSearches(row?.searches)),
    ...(row?.assigned !== 1 && {
      superseded: true as const,
      nextAction: 'finish-turn-and-yield-to-current-work' as const
    })
  }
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
  if (!hasProductReviewResult(db, delivery)) {
    return false
  }
  const result = db
    .prepare(`UPDATE restaurantProductReviewArticles
    SET sessionId = NULL, clientMessageId = NULL, fingerprint = NULL, assigned = 0, phase = NULL, localAssignment = NULL, localReads = '[]'
    WHERE scope = ? AND revision = ? AND productId = ?`)
    .run(delivery.scope, delivery.revision, delivery.article.id)
  return result.changes > 0
}

export function interruptProductReviewArticle(
  db: Database,
  delivery: ProductReviewDelivery,
  error: string | null
): number {
  const row = db
    .prepare(`SELECT attempts FROM restaurantProductReviewArticles
    WHERE scope = ? AND revision = ? AND productId = ? AND (completedAt IS NULL OR phase = 'local-duplicates')`)
    .get(delivery.scope, delivery.revision, delivery.article.id)
  if (!row) {
    return 0
  }
  // A superseded assignment is released without counting an attempt against the article.
  const attempts = Number(row.attempts) + Number(error !== null)
  const retryAt =
    error === null ? 0 : Date.now() + Math.min(900_000, 60_000 * 2 ** Math.min(attempts - 1, 4))
  db.prepare(`UPDATE restaurantProductReviewArticles
    SET attempts = ?, retryAt = CASE WHEN ? THEN ? ELSE retryAt END, lastError = coalesce(?, lastError), sessionId = NULL, clientMessageId = NULL, fingerprint = NULL, assigned = 0, phase = NULL, localAssignment = NULL, localReads = '[]'
    WHERE scope = ? AND revision = ? AND productId = ? AND (completedAt IS NULL OR phase = 'local-duplicates')`).run(
    attempts,
    Number(error !== null),
    retryAt,
    error?.slice(0, 1000) ?? null,
    delivery.scope,
    delivery.revision,
    delivery.article.id
  )
  return retryAt
}
