import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type Database from '../sqlite/sync-database'

type Availability = NonNullable<PegolottiCatalogueProduct['availability']>

export type OrderCatalogueAvailabilityProof =
  | { source: 'catalogue'; availability: Availability; observedAt: string | null }
  | {
      source: 'verified-source-absence'
      availability: 'unavailable'
      observedAt: string
      httpStatus: 404 | 410
    }
  | { source: 'missing-catalogue-item'; availability: 'unknown'; observedAt: null }

type CatalogueDocument = Pick<PegolottiCatalogueProduct, 'availability'> & {
  observedAt: string | null
}
type MatchingSourceAbsence = {
  proofVersion: number
  status: number
  observedAt: number
}

export function orderCatalogueAvailabilityProof(
  document: CatalogueDocument | null,
  sourceAbsence?: MatchingSourceAbsence
): OrderCatalogueAvailabilityProof {
  if (!document) {
    return { source: 'missing-catalogue-item', availability: 'unknown', observedAt: null }
  }
  const documentTime = document.observedAt ? Date.parse(document.observedAt) : Number.NaN
  if (
    sourceAbsence?.proofVersion === 1 &&
    (sourceAbsence.status === 404 || sourceAbsence.status === 410) &&
    Number.isSafeInteger(sourceAbsence.observedAt) &&
    sourceAbsence.observedAt > 0 &&
    sourceAbsence.observedAt <= 8_640_000_000_000_000 &&
    (!Number.isFinite(documentTime) || sourceAbsence.observedAt >= documentTime)
  ) {
    return {
      source: 'verified-source-absence',
      availability: 'unavailable',
      observedAt: new Date(sourceAbsence.observedAt).toISOString(),
      httpStatus: sourceAbsence.status
    }
  }
  return {
    source: 'catalogue',
    availability: document.availability ?? 'unknown',
    observedAt: Number.isFinite(documentTime) ? new Date(documentTime).toISOString() : null
  }
}

export function readOrderCatalogueAvailabilityProofs(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  productIds: readonly string[]
): ReadonlyMap<string, OrderCatalogueAvailabilityProof> {
  const rows = db
    .prepare(`SELECT requested.value AS productId, product.id AS present,
        json_extract(product.document, '$.availability') AS availability,
        json_extract(product.document, '$.observedAt') AS catalogueObservedAt,
        absence.proofVersion, absence.status, absence.observedAt AS absenceObservedAt
      FROM json_each(?) requested
      LEFT JOIN supplierCatalogueProducts product
        ON product.supplierId = ? AND product.id = requested.value AND json_valid(product.document)
      LEFT JOIN supplierAccounts account ON account.supplierId = product.supplierId
      LEFT JOIN supplierCatalogueUnavailableSources absence
        ON absence.supplierId = product.supplierId AND absence.accountKey = account.accountKey
        AND absence.sourceUrl = json_extract(product.document, '$.sourceUrl')`)
    .all(JSON.stringify(productIds), supplierId)
  const proofs = new Map<string, OrderCatalogueAvailabilityProof>()
  for (const row of rows) {
    if (typeof row.productId !== 'string') {
      continue
    }
    const availability =
      row.availability === 'available' || row.availability === 'unavailable'
        ? row.availability
        : 'unknown'
    const absence =
      typeof row.proofVersion === 'number' &&
      typeof row.status === 'number' &&
      typeof row.absenceObservedAt === 'number'
        ? { proofVersion: row.proofVersion, status: row.status, observedAt: row.absenceObservedAt }
        : undefined
    const document = row.present
      ? ({
          availability,
          observedAt: typeof row.catalogueObservedAt === 'string' ? row.catalogueObservedAt : null
        } as const)
      : null
    proofs.set(row.productId, orderCatalogueAvailabilityProof(document, absence))
  }
  return proofs
}

export type OrderCatalogueCandidateAvailability = {
  productId: string
  availabilityProof: OrderCatalogueAvailabilityProof
}

export {
  validateOrderCatalogueProposalOffers,
  type OrderCatalogueProposalRefusal,
  type OrderCataloguePublicationRefusal
} from './order-catalogue-publication-refusal'
