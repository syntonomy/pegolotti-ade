import { createHash } from 'node:crypto'
import type Database from '../sqlite/sync-database'
import type { RestaurantProductProposalCandidate } from './restaurant-product-proposals'

export const PRODUCT_PROPOSAL_CANDIDATE_LIMIT = 12

export type RecordedProposalCandidate = RestaurantProductProposalCandidate & {
  conversionReservation: string
  acceptedLinkId?: string | null
}

/** Keeps earlier replacement suggestions when a later call proposes other offers for the article. */
export function recordedProposalCandidates(
  db: Database,
  uid: string,
  revision: number | null,
  proposed: readonly RecordedProposalCandidate[],
  carriedSuppliers: readonly string[]
) {
  const ordered = withEarlierAlternatives(db, uid, revision, proposed, carriedSuppliers).toSorted(
    (first, second) =>
      first.supplierId.localeCompare(second.supplierId) ||
      first.supplierProductId.localeCompare(second.supplierProductId)
  )
  // The decision, not the wording of its proof, makes a new revision.
  const decisions = ordered.map(
    ({ supplierId, supplierProductId, kind, conversionReservation }) => [
      supplierId,
      supplierProductId,
      kind,
      Boolean(conversionReservation)
    ]
  )
  return {
    ordered,
    fingerprint: createHash('sha256').update(JSON.stringify(decisions)).digest('hex')
  }
}

function withEarlierAlternatives(
  db: Database,
  uid: string,
  revision: number | null,
  candidates: readonly RecordedProposalCandidate[],
  carriedSuppliers: readonly string[]
): RecordedProposalCandidate[] {
  if (revision === null || !carriedSuppliers.length) {
    return [...candidates]
  }
  const proposed = new Set(
    candidates.map(({ supplierId, supplierProductId }) =>
      JSON.stringify([supplierId, supplierProductId])
    )
  )
  const earlier = db
    .prepare(`SELECT supplierId, supplierProductId, kind, evidence, conversionReservation, acceptedLinkId
    FROM restaurantProductProposalCandidates
    WHERE uid = ? AND revision = ? AND kind = 'alternative' AND withdrawnAt IS NULL
      AND supplierId IN (SELECT value FROM json_each(?))
    ORDER BY rowid`)
    .all(uid, revision, JSON.stringify(carriedSuppliers))
    .flatMap((row) =>
      proposed.has(JSON.stringify([row.supplierId, row.supplierProductId]))
        ? []
        : [
            {
              supplierId: String(row.supplierId),
              supplierProductId: String(row.supplierProductId),
              kind: 'alternative' as const,
              evidence: String(row.evidence),
              conversionReservation: String(row.conversionReservation ?? ''),
              acceptedLinkId: typeof row.acceptedLinkId === 'string' ? row.acceptedLinkId : null
            }
          ]
    )
  return [
    ...candidates,
    ...earlier.slice(0, Math.max(0, PRODUCT_PROPOSAL_CANDIDATE_LIMIT - candidates.length))
  ]
}
