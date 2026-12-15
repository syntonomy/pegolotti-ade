import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiStoreReviewConclusion,
  PegolottiStoreReviewReceipt
} from '../../shared/pegolotti-store-review'
import type Database from '../sqlite/sync-database'
import type { ProductReviewMaterial } from './restaurant-product-review-work'
import { canonicalRestaurantProductId } from './restaurant-store-records'
import { readProductReviewProgress } from './restaurant-product-review-progress'
import { completeLocalProductReview } from './restaurant-product-local-review'
import { previouslyExaminedProductReviewSuppliers } from './restaurant-product-review-continuity'
import {
  assertProductReviewSearchCoverage,
  productReviewSearchCoverage,
  readProductReviewSearches
} from './restaurant-product-review-searches'

/** Least to most telling: a needs-review stays visible to the owner after a later search. */
const OUTCOME_RANK = ['no-match', 'reviewed', 'needs-review'] as const

export function completeProductReviewArticle(
  db: Database,
  material: ProductReviewMaterial,
  suppliers: readonly PegolottiLiveSupplierId[],
  conclusion: PegolottiStoreReviewConclusion
): PegolottiStoreReviewReceipt {
  const target = db
    .prepare(`SELECT assigned FROM restaurantProductReviewArticles
    WHERE scope = ? AND revision = ? AND productId = ?`)
    .get(material.scope, material.revision, conclusion.articleId)
  if (conclusion.revision !== material.revision || target?.assigned !== 1) {
    const canonical = canonicalRestaurantProductId(db, conclusion.articleId)
    const exists = db.prepare('SELECT 1 FROM restaurantProducts WHERE id = ?').get(canonical)
    const progress = readProductReviewProgress(db, material)
    return {
      recorded: false,
      superseded: true,
      articleId: conclusion.articleId,
      revision: conclusion.revision,
      currentRevision: material.revision,
      canonicalArticleId: exists ? canonical : null,
      nextArticleId:
        progress.activeArticleId ??
        progress.items.find((item) => item.status === 'pending')?.articleId ??
        null,
      nextAction: 'finish-turn-and-yield-to-current-work'
    }
  }
  if (conclusion.phase === 'local-duplicates') {
    completeLocalProductReview(db, material, conclusion)
    return { recorded: true, articleId: conclusion.articleId, revision: conclusion.revision }
  }
  const phase = db
    .prepare(`SELECT phase FROM restaurantProductReviewArticles WHERE scope = ? AND productId = ?`)
    .get(material.scope, conclusion.articleId)?.phase
  if (phase === 'local-duplicates') {
    throw new Error('Termine d’abord les décisions de la famille locale confiée.')
  }
  const proof = db
    .prepare(`SELECT articleReadAt, searches, publicationError, examinedSuppliers, outcome, summary, concludedAt FROM restaurantProductReviewArticles
    WHERE scope = ? AND revision = ? AND productId = ?`)
    .get(material.scope, material.revision, conclusion.articleId)
  // An article reopened for a new supplier is searched there alone; its earlier suppliers still count.
  const previous = previouslyExaminedProductReviewSuppliers(proof, suppliers)
  const remaining = suppliers.filter((supplier) => !previous.includes(supplier))
  const examined = [...new Set([...previous, ...conclusion.examinedSuppliers])].sort()
  if (
    conclusion.revision !== material.revision ||
    remaining.some((supplier) => !conclusion.examinedSuppliers.includes(supplier)) ||
    !conclusion.summary.trim()
  ) {
    throw new Error(
      'Relis la révision courante et examine tous les fournisseurs avant de conclure cet article.'
    )
  }
  if (typeof proof?.publicationError === 'string') {
    throw new Error(
      `Le rapprochement doit être repris avant de conclure : ${proof.publicationError}`
    )
  }
  const searches = productReviewSearchCoverage(readProductReviewSearches(proof?.searches))
  if (
    !proof?.articleReadAt ||
    remaining.some((supplier) => !searches.some((search) => search.supplierId === supplier))
  ) {
    throw new Error(
      'La lecture de cet article et une recherche réussie chez chaque fournisseur doivent précéder sa conclusion.'
    )
  }
  assertProductReviewSearchCoverage(searches, conclusion)
  // A supplemental search adds to the earlier conclusion: nothing new found keeps what was.
  const earlier = previous.length > 0 ? proof : undefined
  const ranked: readonly unknown[] = OUTCOME_RANK
  const rank = (value: unknown) => ranked.indexOf(value)
  const outcome = OUTCOME_RANK[Math.max(rank(earlier?.outcome), rank(conclusion.outcome))]
  const summary = [earlier?.summary, conclusion.summary, conclusion.incompleteReason]
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean)
    .join('\n')
  // A merged "no-match" stays dated by its oldest search, so the monthly full search still comes due.
  const concludedAt =
    outcome === 'no-match' && typeof earlier?.concludedAt === 'string'
      ? earlier.concludedAt
      : new Date().toISOString()
  const result = db
    .prepare(`UPDATE restaurantProductReviewArticles
    SET outcome = ?, summary = ?, examinedSuppliers = ?, completedAt = ?, concludedAt = ?, lastError = NULL, retryAt = 0
    WHERE scope = ? AND revision = ? AND productId = ? AND assigned = 1`)
    .run(
      outcome,
      summary,
      JSON.stringify(examined),
      concludedAt,
      concludedAt,
      material.scope,
      material.revision,
      conclusion.articleId
    )
  if (!result.changes) {
    throw new Error('Cet article ne correspond plus à une revue distribuée dans cette révision.')
  }
  return { recorded: true, articleId: conclusion.articleId, revision: conclusion.revision }
}
