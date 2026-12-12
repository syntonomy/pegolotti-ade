import type Database from '../sqlite/sync-database'
import type { ProductReviewMaterial } from './restaurant-product-review-work'

export const productReviewArticleEvidence = `json_array(article.name, article.unit, json(?),
  (SELECT json_group_array(identity) FROM (SELECT identity FROM restaurantPurchaseProductKeys
    WHERE productId = article.id ORDER BY identity)),
  (SELECT json_array(brand, size) FROM restaurantReplacementRules))`

/** A conclusion holds while its evidence is unchanged; a "no-match" is searched again once a month. */
export const keptProductReviewConclusion = (
  row: string,
  evidence: string
) => `(${row}.completedAt IS NOT NULL
  AND ${row}.evidence = ${evidence}
  AND (${row}.outcome IS NOT 'no-match' OR ${row}.completedAt > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-30 days')))`

/** Takes over conclusions from an earlier workflow version or supplier list when the article's evidence is unchanged. */
export function adoptEarlierProductReviewConclusions(
  db: Database,
  material: ProductReviewMaterial
): void {
  db.prepare(`UPDATE restaurantProductReviewArticles AS work
    SET (outcome, summary, examinedSuppliers, completedAt) = (
      SELECT earlier.outcome, earlier.summary, earlier.examinedSuppliers, earlier.completedAt
      FROM restaurantProductReviewArticles AS earlier
      WHERE earlier.scope <> work.scope AND earlier.productId = work.productId
        AND ${keptProductReviewConclusion('earlier', 'work.evidence')}
        AND json_valid(earlier.scope) AND json_extract(earlier.scope, '$[1]') = ?
      ORDER BY earlier.completedAt DESC LIMIT 1)
    WHERE work.scope = ? AND work.revision = ? AND work.completedAt IS NULL AND work.assigned = 0
      AND work.attempts = 0 AND work.evidence IS NOT NULL
      AND EXISTS (SELECT 1 FROM restaurantProductReviewArticles AS earlier
        WHERE earlier.scope <> work.scope AND earlier.productId = work.productId
          AND ${keptProductReviewConclusion('earlier', 'work.evidence')}
          AND json_valid(earlier.scope) AND json_extract(earlier.scope, '$[1]') = ?)`).run(
    material.botId,
    material.scope,
    material.revision,
    material.botId
  )
}
