import { isPegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  PEGOLOTTI_PROPOSAL_KINDS,
  storeRelationshipLinkKind,
  type PegolottiStoreOfferInput,
  type PegolottiStoreProposalCandidate,
  type PegolottiStoreProposalDecision,
  type PegolottiStoreProposalDecisions
} from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import { reservedRestaurantProductConversion } from './restaurant-product-conversion-reservations'
import { readOrderCatalogueAvailabilityProofs } from './supplier-order-catalogue-proposal-evidence'

export function readPendingRestaurantProductProposals(db: Database, productIds: readonly string[]) {
  if (productIds.length === 0) {
    return []
  }
  return db
    .prepare(`
    SELECT proposal.uid, proposal.botId, proposal.productId
    FROM restaurantProductProposalSets AS proposal
    LEFT JOIN restaurantProducts AS article ON article.id = proposal.productId
    WHERE COALESCE(article.mergedInto, proposal.productId) IN (SELECT value FROM json_each(?))
      AND proposal.nativeVersion IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM restaurantProductProposalCandidates AS candidate
        WHERE candidate.uid = proposal.uid AND candidate.revision = proposal.revision
          AND candidate.acceptedLinkId IS NULL AND candidate.disposition IS NOT 'rejected'
      )
    ORDER BY proposal.uid
  `)
    .all(JSON.stringify(productIds))
    .map(({ uid, botId, productId }) => ({
      uid: String(uid),
      botId: String(botId),
      productId: String(productId)
    }))
}

export function requireRestaurantProductProposal(
  db: Database,
  input: PegolottiStoreOfferInput
):
  | { replay: boolean; relationship: PegolottiStoreProposalCandidate['kind'] | undefined }
  | undefined {
  if (!input.proposal) {
    return undefined
  }
  const candidate = db
    .prepare(`
    SELECT candidate.kind, candidate.disposition, candidate.acceptedLinkId, candidate.withdrawnAt,
      link.id AS exactActiveLinkId, link.relationship AS confirmedRelationship
    FROM restaurantProductProposalCandidates AS candidate
    JOIN restaurantProductProposalSets AS proposal ON proposal.uid = candidate.uid
      AND proposal.revision = candidate.revision
    LEFT JOIN restaurantProductOffers AS link ON link.id = candidate.acceptedLinkId
      AND link.productId = COALESCE((SELECT mergedInto FROM restaurantProducts WHERE id = proposal.productId), proposal.productId) AND link.supplierId = candidate.supplierId
      AND link.supplierProductId = candidate.supplierProductId AND link.endedAt IS NULL
      AND link.kind = ? AND link.quantityPerPack IS ?
    WHERE COALESCE((SELECT mergedInto FROM restaurantProducts WHERE id = proposal.productId), proposal.productId) = ? AND candidate.uid = ? AND candidate.revision = ?
      AND candidate.supplierId = ? AND candidate.supplierProductId = ?
  `)
    .get(
      input.kind,
      input.quantityPerPack,
      input.productId,
      input.proposal.uid,
      input.proposal.revision,
      input.supplierId,
      input.supplierProductId
    )
  if (
    !candidate ||
    candidate.disposition === 'rejected' ||
    candidate.withdrawnAt !== null ||
    (candidate.acceptedLinkId !== null &&
      (candidate.exactActiveLinkId !== candidate.acceptedLinkId ||
        (input.relationship !== undefined &&
          input.relationship !==
            (candidate.confirmedRelationship ??
              (input.kind === 'exact' ? 'identique' : 'alternative')))))
  ) {
    throw new Error('Cette proposition a changé. Ouvre-la de nouveau pour vérifier la référence.')
  }
  const proposed = PEGOLOTTI_PROPOSAL_KINDS.find((value) => value === candidate.kind)
  const relationship =
    proposed && storeRelationshipLinkKind(proposed) === input.kind ? proposed : undefined
  if (candidate.acceptedLinkId !== null) {
    return { replay: true, relationship }
  }
  const { supplierId, supplierProductId } = input
  const proof = readOrderCatalogueAvailabilityProofs(db, supplierId, [supplierProductId]).get(
    supplierProductId
  )
  if (!proof || proof.source === 'missing-catalogue-item' || proof.availability === 'unavailable') {
    throw new Error('Cette référence est indisponible dans le catalogue actuel.')
  }
  return { replay: false, relationship }
}

export function readRestaurantProductProposalReview(db: Database, uid: string) {
  const proposal = db
    .prepare(`
    SELECT botId, productId, revision,
      COALESCE((SELECT mergedInto FROM restaurantProducts WHERE id = productId), productId) AS canonicalProductId
    FROM restaurantProductProposalSets WHERE uid = ?
  `)
    .get(uid)
  if (!proposal) {
    return null
  }
  const rows = db
    .prepare(`
    SELECT c.supplierId, c.supplierProductId, c.kind, c.evidence, c.conversionReservation, c.acceptedLinkId, c.withdrawnAt,
      c.disposition, l.kind AS confirmedKind, l.relationship AS confirmedRelationship
    FROM restaurantProductProposalCandidates AS c
    LEFT JOIN restaurantProductOffers AS l ON l.id = c.acceptedLinkId
    WHERE c.uid = ? AND c.revision = ? ORDER BY c.supplierId, c.supplierProductId
  `)
    .all(uid, Number(proposal.revision))
  const candidates: Omit<PegolottiStoreProposalCandidate, 'offer'>[] = []
  for (const row of rows) {
    const kind = PEGOLOTTI_PROPOSAL_KINDS.find((value) => value === row.kind)
    if (!kind || !isPegolottiLiveSupplierId(row.supplierId)) {
      return null
    }
    candidates.push({
      kind,
      ...(row.confirmedKind && {
        confirmedRelationship:
          PEGOLOTTI_PROPOSAL_KINDS.find((value) => value === row.confirmedRelationship) ??
          (row.confirmedKind === 'alternative' ? 'alternative' : 'identique')
      }),
      supplierId: row.supplierId,
      supplierProductId: String(row.supplierProductId),
      evidence: String(row.evidence),
      ...(reservedRestaurantProductConversion(row) && {
        conversionReservation: reservedRestaurantProductConversion(row)!
      }),
      decision: row.withdrawnAt
        ? 'withdrawn'
        : row.acceptedLinkId
          ? 'accepted'
          : row.disposition === 'rejected' || row.disposition === 'deferred'
            ? row.disposition
            : 'pending'
    })
  }
  return {
    uid,
    botId: String(proposal.botId),
    productId: String(proposal.productId),
    canonicalProductId: String(proposal.canonicalProductId),
    revision: Number(proposal.revision),
    candidates
  }
}

export function decideRestaurantProductProposal(
  db: Database,
  input: PegolottiStoreProposalDecision | PegolottiStoreProposalDecisions
): void {
  const candidates = 'candidates' in input ? input.candidates : [input]
  db.exec('SAVEPOINT restaurantProductProposalDecision')
  try {
    for (const { supplierId, supplierProductId } of candidates) {
      decideCandidate(db, { ...input, supplierId, supplierProductId })
    }
    db.exec('RELEASE restaurantProductProposalDecision')
  } catch (error) {
    db.exec(
      'ROLLBACK TO restaurantProductProposalDecision; RELEASE restaurantProductProposalDecision'
    )
    throw error
  }
}

function decideCandidate(
  db: Database,
  { uid, revision, supplierId, supplierProductId, decision }: PegolottiStoreProposalDecision
): void {
  const current = db
    .prepare(`
    SELECT candidate.disposition, candidate.acceptedLinkId
    FROM restaurantProductProposalCandidates AS candidate
    JOIN restaurantProductProposalSets AS proposal ON proposal.uid = candidate.uid
      AND proposal.revision = candidate.revision
    WHERE candidate.uid = ? AND candidate.revision = ?
      AND candidate.supplierId = ? AND candidate.supplierProductId = ?
  `)
    .get(uid, revision, supplierId, supplierProductId)
  if (current && current.acceptedLinkId === null && current.disposition === decision) {
    return
  }
  const result = db
    .prepare(`
    UPDATE restaurantProductProposalCandidates SET disposition = ?, decidedAt = ?
    WHERE uid = ? AND revision = ? AND supplierId = ? AND supplierProductId = ?
      AND acceptedLinkId IS NULL AND disposition IS NOT 'rejected'
      AND EXISTS (SELECT 1 FROM restaurantProductProposalSets WHERE uid = ? AND revision = ?)
  `)
    .run(
      decision,
      new Date().toISOString(),
      uid,
      revision,
      supplierId,
      supplierProductId,
      uid,
      revision
    )
  if (!result.changes) {
    throw new Error('Cette proposition a changé. Ouvre-la de nouveau pour vérifier la référence.')
  }
}

export const completedProductProposalQuery = `
  FROM restaurantProductProposalSets AS proposal
  WHERE proposal.completeAutomatically = 1 AND proposal.synchronized = 0
    AND NOT EXISTS (
      SELECT 1 FROM restaurantProductProposalCandidates AS candidate
      WHERE candidate.uid = proposal.uid AND candidate.revision = proposal.revision
        AND candidate.acceptedLinkId IS NULL AND candidate.disposition IS NOT 'rejected'
        AND candidate.kind <> 'alternative'
    )
`

export function readCompletableNativeProductProposals(db: Database, productId?: string): string[] {
  const productFilter =
    productId === undefined
      ? ''
      : `AND COALESCE(
    (SELECT mergedInto FROM restaurantProducts WHERE id = proposal.productId), proposal.productId) = ?`
  const args = productId === undefined ? [] : [productId]
  return db
    .prepare(`
    SELECT proposal.uid ${completedProductProposalQuery} ${productFilter}
  `)
    .all(...args)
    .map(({ uid }) => String(uid))
}

export function acceptRestaurantProductProposal(
  db: Database,
  { productId, supplierId, supplierProductId }: PegolottiStoreOfferInput,
  linkId: string,
  automatic = false
): void {
  db.prepare(`
    UPDATE restaurantProductProposalCandidates AS candidate
    SET acceptedLinkId = ?, disposition = NULL, decidedAt = ?
    WHERE supplierId = ? AND supplierProductId = ? AND acceptedLinkId IS NULL
      AND disposition IS NOT 'rejected'
      AND (? = 0 OR (disposition IS NULL AND withdrawnAt IS NULL))
      AND EXISTS (
        SELECT 1 FROM restaurantProductProposalSets AS proposal
        WHERE proposal.uid = candidate.uid AND
          COALESCE((SELECT mergedInto FROM restaurantProducts WHERE id = proposal.productId), proposal.productId) = ?
          AND proposal.revision = candidate.revision
      )
  `).run(
    linkId,
    new Date().toISOString(),
    supplierId,
    supplierProductId,
    Number(automatic),
    productId
  )
}
