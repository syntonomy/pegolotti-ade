import type Database from '../sqlite/sync-database'
import { ReviewedRestaurantMatchStale } from './restaurant-product-match-evidence'
import {
  applyReviewedRestaurantMatch,
  ReviewedRestaurantMatchPending,
  type ReviewedStoreMatch
} from './restaurant-product-reviewed-matches'

export function applyReviewedRestaurantMatches(
  db: Database,
  uid: string,
  revision: number,
  matches: readonly ReviewedStoreMatch[]
) {
  const current = db
    .prepare('SELECT productId, revision FROM restaurantProductProposalSets WHERE uid = ?')
    .get(uid)
  if (!current || current.revision !== revision) {
    throw new ReviewedRestaurantMatchStale(
      'La proposition a changé : reprends la revue de cet article.'
    )
  }
  const applied: ReturnType<typeof applyReviewedRestaurantMatch>[] = []
  const pending: { supplierId: string; supplierProductId: string; reason: string }[] = []
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const match of matches) {
      db.exec('SAVEPOINT restaurantReviewedMatch')
      try {
        applied.push(
          applyReviewedRestaurantMatch(db, String(current.productId), uid, revision, match)
        )
        db.exec('RELEASE restaurantReviewedMatch')
      } catch (error) {
        db.exec('ROLLBACK TO restaurantReviewedMatch; RELEASE restaurantReviewedMatch')
        if (!(error instanceof ReviewedRestaurantMatchPending)) {
          throw error
        }
        const reason =
          error instanceof Error ? error.message : 'Le rapprochement doit être réexaminé.'
        db.prepare(`UPDATE restaurantProductProposalCandidates
          SET evidence = evidence || char(10) || ?
          WHERE uid = ? AND revision = ? AND supplierId = ? AND supplierProductId = ?
            AND instr(evidence, ?) = 0
        `).run(
          `À vérifier ${reason}`,
          uid,
          revision,
          match.offer.supplierId,
          match.offer.id,
          reason
        )
        pending.push({
          supplierId: match.offer.supplierId,
          supplierProductId: match.offer.id,
          reason
        })
      }
    }
    db.exec('COMMIT')
    return { appliques: applied, a_verifier: pending }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
