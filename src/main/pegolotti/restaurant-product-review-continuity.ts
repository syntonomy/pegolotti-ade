import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import type { ProductReviewMaterial } from './restaurant-product-review-work'

// The supplier list stays out: a new supplier is searched alone instead of reopening every article.
export const productReviewArticleEvidence = `json_array(article.name, article.unit,
  (SELECT json_group_array(identity) FROM (SELECT identity FROM restaurantPurchaseProductKeys
    WHERE productId = article.id ORDER BY identity)),
  (SELECT json_array(brand, size) FROM restaurantReplacementRules))`

/** Earlier evidence carried the supplier list third; comparing without it keeps those conclusions. */
export const sameProductReviewEvidence = (row: string, evidence: string) =>
  `(CASE WHEN json_array_length(${row}.evidence) = 5 THEN json_remove(${row}.evidence, '$[2]')
    ELSE ${row}.evidence END) = ${evidence}`

const NO_MATCH_SEARCH_DAYS = 30

/** A "no-match" is searched again once a month; an undated one counts as due. */
const currentProductReviewOutcome = (row: string, concludedAt: string) =>
  `(${row}.outcome IS NOT 'no-match' OR ${concludedAt} > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-${NO_MATCH_SEARCH_DAYS} days'))`

/** A conclusion holds while its evidence is unchanged and its outcome is still current. */
export const keptProductReviewConclusion = (
  row: string,
  evidence: string
) => `(${row}.completedAt IS NOT NULL
  AND ${sameProductReviewEvidence(row, evidence)}
  AND ${currentProductReviewOutcome(row, `${row}.completedAt`)})`

/** Suppliers an open article was already searched at; none when they leave nothing new to search
 *  or the earlier "no-match" is due for a full search again. */
export function previouslyExaminedProductReviewSuppliers(
  row: { examinedSuppliers?: unknown; outcome?: unknown; concludedAt?: unknown } | undefined,
  suppliers: readonly PegolottiLiveSupplierId[]
): PegolottiLiveSupplierId[] {
  const value = row?.examinedSuppliers
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : null
  const examined = Array.isArray(parsed) ? parsed.filter(isPegolottiLiveSupplierId) : []
  const concludedAt =
    typeof row?.concludedAt === 'string' ? Date.parse(row.concludedAt) : Number.NaN
  const due =
    row?.outcome === 'no-match' && !(concludedAt > Date.now() - NO_MATCH_SEARCH_DAYS * 86_400_000)
  return due || suppliers.every((id) => examined.includes(id)) ? [] : examined
}

const unexaminedCatalogueSupplier = `EXISTS (SELECT 1 FROM json_each(?) AS supplier WHERE supplier.value NOT IN
  (SELECT value FROM json_each(CASE WHEN json_valid(examinedSuppliers) THEN examinedSuppliers ELSE '[]' END)))`

/** Keeps each article's conclusion in step with the catalogue suppliers it must cover. */
export function alignProductReviewsWithSuppliers(
  db: Database,
  material: ProductReviewMaterial
): void {
  adoptEarlierProductReviewConclusions(db, material)
  reopenProductReviewsForNewSuppliers(db, material)
  restoreProductReviewsCoveringSuppliers(db, material)
}

/** Reopens a concluded article for just the catalogue suppliers it was never searched at; its
 *  earlier outcome and summary stay for the supplemental conclusion to merge with. */
function reopenProductReviewsForNewSuppliers(db: Database, material: ProductReviewMaterial): void {
  db.prepare(`UPDATE restaurantProductReviewArticles SET completedAt = NULL
    WHERE scope = ? AND revision = ? AND completedAt IS NOT NULL AND assigned = 0
      AND ${unexaminedCatalogueSupplier}
      AND EXISTS (SELECT 1 FROM restaurantPurchaseProductKeys AS purchase
        WHERE purchase.productId = restaurantProductReviewArticles.productId
          AND purchase.supplierId IN (SELECT value FROM json_each(?)))`).run(
    material.scope,
    material.revision,
    JSON.stringify(material.suppliers),
    JSON.stringify(material.suppliers)
  )
}

/** A reopened article whose earlier search covers the suppliers again (one was withdrawn) stays
 *  concluded; one reopened before its conclusion was dated takes the restore time. */
function restoreProductReviewsCoveringSuppliers(
  db: Database,
  material: ProductReviewMaterial
): void {
  db.prepare(`UPDATE restaurantProductReviewArticles
    SET completedAt = coalesce(concludedAt, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    WHERE scope = ? AND revision = ? AND completedAt IS NULL AND assigned = 0 AND attempts = 0
      AND outcome IS NOT NULL AND NOT ${unexaminedCatalogueSupplier}
      AND ${currentProductReviewOutcome('restaurantProductReviewArticles', 'concludedAt')}`).run(
    material.scope,
    material.revision,
    JSON.stringify(material.suppliers)
  )
}

/** Takes over conclusions from an earlier workflow version or supplier list when the article's
 *  evidence is unchanged and it carries no conclusion of its own. */
function adoptEarlierProductReviewConclusions(db: Database, material: ProductReviewMaterial): void {
  db.prepare(`UPDATE restaurantProductReviewArticles AS work
    SET (outcome, summary, examinedSuppliers, completedAt, concludedAt) = (
      SELECT earlier.outcome, earlier.summary, earlier.examinedSuppliers, earlier.completedAt, earlier.completedAt
      FROM restaurantProductReviewArticles AS earlier
      WHERE earlier.scope <> work.scope AND earlier.productId = work.productId
        AND ${keptProductReviewConclusion('earlier', 'work.evidence')}
        AND json_valid(earlier.scope) AND json_extract(earlier.scope, '$[1]') = ?
      ORDER BY earlier.completedAt DESC LIMIT 1)
    WHERE work.scope = ? AND work.revision = ? AND work.completedAt IS NULL AND work.assigned = 0
      AND work.attempts = 0 AND work.evidence IS NOT NULL AND work.outcome IS NULL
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
