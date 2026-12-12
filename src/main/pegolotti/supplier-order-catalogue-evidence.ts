import { createHash } from 'node:crypto'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import { purchaseProductKey } from './restaurant-purchase-identity'
import { readRestaurantPurchaseProductSelection } from './restaurant-purchase-product-resolution'
import { readOrderCatalogueMatchEvidence } from './supplier-order-catalogue'
import type { SupplierOrderCatalogueCaseRef } from './supplier-order-catalogue-cases'
import { readSupplierOrder, supplierOrderLineSchema } from './supplier-orders'
import { isSupplierMerchandiseLine } from './supplier-purchase-line'
import {
  orderCatalogueAvailabilityProof,
  readOrderCatalogueAvailabilityProofs,
  type OrderCatalogueCandidateAvailability
} from './supplier-order-catalogue-proposal-evidence'
import {
  archiveSupplierOrderCatalogueCaseProof,
  hasEarlierProductCase,
  readSupplierOrderCatalogueCaseProof
} from './supplier-order-catalogue-case-proofs'
import {
  orderCataloguePurchaseLineMaterial,
  orderCatalogueReferenceMaterial
} from './supplier-order-catalogue-material-evidence'

type CaseEvidence = NonNullable<ReturnType<typeof readOrderCaseEvidenceCandidates>>[number]

export type SupplierOrderCatalogueCase = Omit<CaseEvidence, 'candidates'> & {
  articleId: string | null
  latestEvidenceRevision: string
  previousWorkRevision: string | null
  candidates: (CaseEvidence['candidates'][number] & OrderCatalogueCandidateAvailability)[]
}

function fingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function sameMatchingEvidence(previous: CaseEvidence, current: CaseEvidence): boolean {
  const material = ({
    line,
    candidates,
    reason,
    storeCandidates,
    catalogueStatus
  }: CaseEvidence) => [
    orderCataloguePurchaseLineMaterial(line),
    reason,
    candidates.map(orderCatalogueReferenceMaterial),
    storeCandidates ?? [],
    catalogueStatus ?? null
  ]
  return JSON.stringify(material(previous)) === JSON.stringify(material(current))
}

function decodeOrderCaseEvidence(
  json: string,
  { supplierId, caseId, evidenceRevision }: SupplierOrderCatalogueCaseRef
): CaseEvidence | null {
  const evidence = JSON.parse(json) as CaseEvidence | null
  if (!evidence || typeof evidence !== 'object') {
    return null
  }
  const { caseId: storedCaseId, evidenceRevision: storedRevision, ...proof } = evidence
  return storedCaseId === caseId &&
    storedRevision === evidenceRevision &&
    proof.supplierId === supplierId &&
    fingerprint(proof) === evidenceRevision
    ? evidence
    : null
}

export function readOrderCaseEvidence(
  db: Database,
  ref: SupplierOrderCatalogueCaseRef
): CaseEvidence | null {
  const json = readSupplierOrderCatalogueCaseProof(db, ref)
  return json === null ? null : decodeOrderCaseEvidence(json, ref)
}

export function readOrderCaseEvidenceCandidates(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  orderId: string
) {
  const catalogue = db
    .prepare('SELECT status FROM supplierCatalogueImports WHERE supplierId = ?')
    .get(supplierId)
  const catalogueReady = catalogue?.status === 'complete' || catalogue?.status === 'partial'
  const order = readSupplierOrder(db, supplierId, orderId)
  if (
    order?.supplierId !== supplierId ||
    order.id !== orderId ||
    order.detailsStatus !== 'available'
  ) {
    return []
  }
  const matcher = readOrderCatalogueMatchEvidence(db, true)
  const occurrences = new Map<string, number>()
  const cases = order.lines.flatMap((raw, index) => {
    const { sourceInvoiceId, sourceInvoiceIssuedOn } = order
    const page = raw.sourceInvoicePage
    const source =
      order.source === 'invoice' && sourceInvoiceId
        ? {
            kind: 'invoice' as const,
            invoiceId: sourceInvoiceId,
            page: typeof page === 'number' && Number.isSafeInteger(page) && page > 0 ? page : null,
            date: sourceInvoiceIssuedOn ?? null
          }
        : order.source === 'portal'
          ? { kind: 'portal' as const }
          : null
    const parsed = supplierOrderLineSchema.safeParse(raw)
    if (
      !source ||
      !parsed.success ||
      !isSupplierMerchandiseLine(parsed.data.name) ||
      parsed.data.quantity === 0
    ) {
      return []
    }
    const line = parsed.data
    const purchaseIdentity = purchaseProductKey(supplierId, line)
    const identity = JSON.stringify([
      source.kind === 'invoice' ? [source.invoiceId, source.page] : null,
      purchaseIdentity
    ])
    const occurrence = (occurrences.get(identity) ?? 0) + 1
    occurrences.set(identity, occurrence)
    const result = matcher(supplierId, line)
    const binding = db
      .prepare('SELECT 1 FROM restaurantPurchaseProductKeys WHERE identity = ?')
      .get(purchaseIdentity)
    const storeCandidates = binding
      ? []
      : readRestaurantPurchaseProductSelection(db, supplierId, line).candidates
    if (
      !storeCandidates.length &&
      (!catalogueReady || raw.catalogueMatch?.status === 'matched' || result.status !== 'ambiguous')
    ) {
      return []
    }
    const caseId = fingerprint([
      'order-catalogue-case-v1',
      supplierId,
      orderId,
      identity,
      occurrence
    ])
    const evidence = {
      supplierId,
      orderId,
      orderReference: order.reference,
      orderedOn: order.orderedOn,
      source,
      lineNumber: index + 1,
      line,
      purchaseIdentity,
      reason: storeCandidates.length
        ? ('store-product-to-review' as const)
        : result.status === 'ambiguous'
          ? result.reason
          : ('label-candidates-to-review' as const),
      candidates: catalogueReady && result.status === 'ambiguous' ? result.candidates : [],
      ...(storeCandidates.length
        ? { storeCandidates, catalogueStatus: String(catalogue?.status ?? 'not-started') }
        : {})
    }
    return [{ caseId, evidenceRevision: fingerprint(evidence), ...evidence }]
  })
  return catalogueReady || cases.length ? cases : null
}

export function persistOrderCases(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  orderId: string
): SupplierOrderCatalogueCaseRef[] | null {
  const candidates = readOrderCaseEvidenceCandidates(db, supplierId, orderId)
  if (!candidates) {
    return null
  }
  const products = new Set<string>()
  const cases = candidates.filter(({ caseId, purchaseIdentity }) => {
    const first = !products.has(purchaseIdentity)
    products.add(purchaseIdentity)
    return first && !hasEarlierProductCase(db, supplierId, caseId, purchaseIdentity)
  })
  const active = new Set(cases.map(({ caseId }) => caseId))
  const previousRows = db
    .prepare(`SELECT caseId, evidenceRevision, evidenceJson FROM supplierOrderCatalogueCases
      WHERE supplierId = ? AND orderId = ? AND current = 1`)
    .all(supplierId, orderId)
  const previous = new Map(previousRows.map((row) => [row.caseId, row]))
  const retire = db.prepare(`UPDATE supplierOrderCatalogueCases SET current = 0
    WHERE supplierId = ? AND caseId = ?`)
  for (const { caseId } of previousRows) {
    if (typeof caseId === 'string' && !active.has(caseId)) {
      retire.run(supplierId, caseId)
    }
  }
  const save = db.prepare(`INSERT INTO supplierOrderCatalogueCases
    (supplierId, orderId, caseId, evidenceRevision, evidenceJson, current) VALUES (?, ?, ?, ?, ?, 1)
    ON CONFLICT (supplierId, caseId) DO UPDATE SET evidenceRevision = excluded.evidenceRevision,
      evidenceJson = excluded.evidenceJson, current = 1
    WHERE supplierOrderCatalogueCases.evidenceRevision <> excluded.evidenceRevision
      OR supplierOrderCatalogueCases.current = 0`)
  const existingCase =
    db.prepare(`SELECT evidenceRevision, evidenceJson FROM supplierOrderCatalogueCases
    WHERE supplierId = ? AND caseId = ?`)
  return cases.map((evidence) => {
    const { caseId, evidenceRevision } = evidence
    const saved = previous.get(caseId) ?? existingCase.get(supplierId, caseId)
    const old =
      saved && typeof saved.evidenceJson === 'string' && typeof saved.evidenceRevision === 'string'
        ? decodeOrderCaseEvidence(saved.evidenceJson, {
            supplierId,
            caseId,
            evidenceRevision: saved.evidenceRevision
          })
        : null
    if (old && old.evidenceRevision !== evidenceRevision) {
      archiveSupplierOrderCatalogueCaseProof(db, old, JSON.stringify(old))
    }
    const activeEvidence = old && sameMatchingEvidence(old, evidence) ? old : evidence
    save.run(
      supplierId,
      orderId,
      caseId,
      activeEvidence.evidenceRevision,
      JSON.stringify(activeEvidence)
    )
    archiveSupplierOrderCatalogueCaseProof(db, evidence, JSON.stringify(evidence))
    return { supplierId, caseId, evidenceRevision: activeEvidence.evidenceRevision }
  })
}

export function readCurrentCase(
  db: Database,
  ref: SupplierOrderCatalogueCaseRef
): SupplierOrderCatalogueCase | null {
  const { supplierId, caseId, evidenceRevision } = ref
  const saved = db
    .prepare(`SELECT orderId, evidenceJson FROM supplierOrderCatalogueCases
      WHERE supplierId = ? AND caseId = ? AND evidenceRevision = ? AND current = 1`)
    .get(supplierId, caseId, evidenceRevision)
  if (typeof saved?.orderId !== 'string' || typeof saved.evidenceJson !== 'string') {
    return null
  }
  const pinned = decodeOrderCaseEvidence(saved.evidenceJson, ref)
  const current = readOrderCaseEvidenceCandidates(db, supplierId, saved.orderId)?.find(
    (candidate) => candidate.caseId === caseId
  )
  if (
    !pinned ||
    !current ||
    !sameMatchingEvidence(pinned, current) ||
    hasEarlierProductCase(db, supplierId, caseId, current.purchaseIdentity)
  ) {
    return null
  }
  const product = db
    .prepare(`SELECT productId FROM restaurantPurchaseProductKeys
      WHERE identity = ? AND supplierId = ?`)
    .get(current.purchaseIdentity, supplierId)
  const earlierWork = db
    .prepare(`SELECT coalesce(
      (SELECT evidenceRevision FROM supplierOrderCatalogueCaseDeliveries
        WHERE supplierId = ? AND caseId = ? AND evidenceRevision <> ? ORDER BY rowid DESC LIMIT 1),
      (SELECT evidenceRevision FROM supplierOrderCatalogueCaseResults
        WHERE supplierId = ? AND caseId = ? AND evidenceRevision <> ? ORDER BY rowid DESC LIMIT 1)
    ) AS evidenceRevision`)
    .get(supplierId, caseId, evidenceRevision, supplierId, caseId, evidenceRevision)
  return {
    ...pinned,
    latestEvidenceRevision: readSupplierOrderCatalogueCaseProof(db, current)
      ? current.evidenceRevision
      : pinned.evidenceRevision,
    previousWorkRevision:
      typeof earlierWork?.evidenceRevision === 'string' ? earlierWork.evidenceRevision : null,
    candidates: readCandidateAvailability(db, supplierId, pinned.candidates),
    articleId: typeof product?.productId === 'string' ? product.productId : null
  }
}

function readCandidateAvailability(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  candidates: CaseEvidence['candidates']
): SupplierOrderCatalogueCase['candidates'] {
  const proofs = readOrderCatalogueAvailabilityProofs(
    db,
    supplierId,
    candidates.map(({ productId }) => productId)
  )
  return candidates.map((candidate) => ({
    ...candidate,
    availabilityProof: proofs.get(candidate.productId) ?? orderCatalogueAvailabilityProof(null)
  }))
}
