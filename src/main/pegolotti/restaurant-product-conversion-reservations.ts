import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import { purchaseAttestedPackQuantity } from './restaurant-purchase-attested-pack'
import { readProduct } from './restaurant-store-records'

const legacyMarker = '\nConversion à vérifier '

export function reservedRestaurantProductConversion(candidate: {
  conversionReservation?: unknown
  evidence?: unknown
}): string | undefined {
  if (typeof candidate.conversionReservation === 'string') {
    return candidate.conversionReservation.trim() || undefined
  }
  if (typeof candidate.evidence !== 'string') {
    return undefined
  }
  const marker = candidate.evidence.lastIndexOf(legacyMarker)
  return marker === -1
    ? undefined
    : candidate.evidence
        .slice(marker + legacyMarker.length)
        .split('\nÀ vérifier ')[0]
        ?.trim() || undefined
}

export function repairReviewedRestaurantConversions(
  db: Database,
  botId: string,
  suppliers: readonly PegolottiLiveSupplierId[]
) {
  if (!suppliers.length) {
    return []
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const candidates = db
      .prepare(`
      SELECT c.uid, c.revision, c.supplierId, c.supplierProductId, c.acceptedLinkId,
        c.evidence, c.conversionReservation, link.productId
      FROM restaurantProductProposalCandidates c
      JOIN restaurantProductProposalSets p ON p.uid = c.uid AND p.revision = c.revision
      JOIN restaurantProductOffers link ON link.id = c.acceptedLinkId
        AND link.supplierId = c.supplierId AND link.supplierProductId = c.supplierProductId
        AND link.productId = COALESCE((SELECT mergedInto FROM restaurantProducts WHERE id = p.productId), p.productId)
      WHERE p.botId = ? AND p.nativeVersion IS NOT NULL
        AND c.supplierId IN (SELECT value FROM json_each(?))
        AND c.disposition IS NULL AND c.withdrawnAt IS NULL
        AND link.endedAt IS NULL AND link.provenance = 'catalogue' AND link.quantityPerPack IS NOT NULL
        AND (length(trim(c.conversionReservation)) > 0 OR (c.conversionReservation IS NULL AND instr(c.evidence, ?) > 0))
        AND NOT EXISTS (
          SELECT 1 FROM restaurantProductProposalCandidates newer
          JOIN restaurantProductProposalSets owner ON owner.uid = newer.uid AND owner.revision = newer.revision
          WHERE newer.acceptedLinkId = link.id AND newer.disposition IS NULL AND newer.withdrawnAt IS NULL
            AND newer.decidedAt > c.decidedAt
            AND coalesce(length(trim(newer.conversionReservation)), 0) = 0
            AND (newer.conversionReservation IS NOT NULL OR instr(newer.evidence, ?) = 0)
        )
    `)
      .all(botId, JSON.stringify(suppliers), legacyMarker, legacyMarker)
    const repaired: {
      uid: string
      revision: number
      productId: string
      supplierId: string
      supplierProductId: string
      linkId: string
    }[] = []
    for (const candidate of candidates) {
      const reservation = reservedRestaurantProductConversion(candidate)
      const details = reservation ? readProduct(db, String(candidate.productId)) : null
      const link = details?.offers.find(({ id }) => id === candidate.acceptedLinkId)
      if (
        !reservation ||
        (details &&
          link?.offer &&
          link.quantityPerPack !== null &&
          purchaseAttestedPackQuantity(
            [...details.offers, ...details.history],
            link.offer,
            details.product.unit
          ) === link.quantityPerPack)
      ) {
        continue
      }
      const changed = db
        .prepare(`UPDATE restaurantProductOffers SET quantityPerPack = NULL
        WHERE id = ? AND endedAt IS NULL AND provenance = 'catalogue' AND quantityPerPack IS NOT NULL
      `)
        .run(candidate.acceptedLinkId!)
      if (!changed.changes) {
        continue
      }
      db.prepare(`UPDATE restaurantProductProposalCandidates SET conversionReservation = ?
        WHERE uid = ? AND revision = ? AND supplierId = ? AND supplierProductId = ?
          AND acceptedLinkId = ? AND disposition IS NULL AND withdrawnAt IS NULL
      `).run(
        reservation,
        candidate.uid!,
        candidate.revision!,
        candidate.supplierId!,
        candidate.supplierProductId!,
        candidate.acceptedLinkId!
      )
      repaired.push({
        uid: String(candidate.uid),
        revision: Number(candidate.revision),
        productId: String(candidate.productId),
        supplierId: String(candidate.supplierId),
        supplierProductId: String(candidate.supplierProductId),
        linkId: String(candidate.acceptedLinkId)
      })
    }
    db.exec('COMMIT')
    return repaired
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
