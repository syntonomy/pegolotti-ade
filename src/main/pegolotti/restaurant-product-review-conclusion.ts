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
import {
  assertProductReviewSearchCoverage,
  productReviewSearchCoverage,
  readProductReviewSearches
} from './restaurant-product-review-searches'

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
    .prepare(`SELECT articleReadAt, searches, publicationError FROM restaurantProductReviewArticles
    WHERE scope = ? AND revision = ? AND productId = ?`)
    .get(material.scope, material.revision, conclusion.articleId)
  if (typeof proof?.publicationError === 'string') {
    throw new Error(
      `Le rapprochement doit être repris avant de conclure : ${proof.publicationError}`
    )
  }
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
  return { recorded: true, articleId: conclusion.articleId, revision: conclusion.revision }
}
