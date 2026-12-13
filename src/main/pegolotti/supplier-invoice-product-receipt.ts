import type {
  InvoiceProductProcessingEntry,
  InvoiceProductProcessingReceipt,
  InvoiceProductProcessingRequest
} from '../../shared/pegolotti-invoice-product-processing'
import type Database from '../sqlite/sync-database'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { readInvoiceReconstructionProof } from './supplier-invoice-reconstruction-proof'

const pageSize = 20

export function invoiceProductProcessingReader(
  snapshot: <Result>(read: (db: Database) => Result) => Result,
  acceptsSupplier: (supplierId: PegolottiLiveSupplierId) => boolean
) {
  return {
    receipt(request: InvoiceProductProcessingRequest) {
      return acceptsSupplier(request.supplierId)
        ? snapshot((db) => readInvoiceProductReceipt(db, request))
        : null
    },
    proof(request: InvoiceProductProcessingRequest) {
      return acceptsSupplier(request.supplierId)
        ? snapshot((db) => readInvoiceReconstructionProof(db, request.supplierId, request.document))
        : null
    }
  }
}

export function readInvoiceProductReceipt(
  db: Database,
  { supplierId, document, afterLine = 0 }: InvoiceProductProcessingRequest
): InvoiceProductProcessingReceipt | null {
  const proof = readInvoiceReconstructionProof(db, supplierId, document)
  if (!proof) {
    return null
  }
  const rows = db
    .prepare(`
    SELECT entry.caseId, entry.evidenceRevision, json_extract(evidenceJson, '$.lineNumber') AS line,
      json_extract(evidenceJson, '$.line.name') AS name,
      json_extract(result.result, '$.kind') AS outcome, result.recordedAt,
      reservation.operationId IS NOT NULL AS assigned,
      CASE WHEN retry.operationId IS NULL THEN incomplete.reason ELSE retry.incompleteReason END AS reason
    FROM supplierOrderCatalogueCases AS entry
    LEFT JOIN supplierOrderCatalogueCaseResults AS result ON result.supplierId = entry.supplierId
      AND result.caseId = entry.caseId AND result.evidenceRevision = entry.evidenceRevision
    LEFT JOIN supplierOrderCatalogueCaseDeliveries AS reservation ON reservation.supplierId = entry.supplierId
      AND reservation.caseId = entry.caseId AND reservation.evidenceRevision = entry.evidenceRevision
    LEFT JOIN supplierOrderCatalogueIncompleteReviews AS incomplete ON incomplete.operationId = reservation.operationId
    LEFT JOIN supplierOrderCatalogueCaseRetries AS retry ON retry.previousOperationId = reservation.operationId
    JOIN json_each(?) AS page ON page.key + 1 = json_extract(evidenceJson, '$.lineNumber')
      AND page.value = json_extract(evidenceJson, '$.source.page')
    WHERE entry.supplierId = ? AND entry.orderId = ? AND entry.current = 1
      AND json_extract(evidenceJson, '$.source.kind') = 'invoice'
      AND json_extract(evidenceJson, '$.source.invoiceId') = ?
      AND json_extract(evidenceJson, '$.lineNumber') > ?
    ORDER BY line LIMIT ?
  `)
    .all(
      JSON.stringify(proof.pages),
      supplierId,
      proof.orderId,
      proof.invoiceId,
      afterLine,
      pageSize + 1
    )
  const entries = rows.slice(0, pageSize).flatMap((row): InvoiceProductProcessingEntry[] => {
    if (
      typeof row.line !== 'number' ||
      typeof row.name !== 'string' ||
      typeof row.caseId !== 'string' ||
      typeof row.evidenceRevision !== 'string'
    ) {
      return []
    }
    const page = proof.pages[row.line - 1]
    if (!page) {
      return []
    }
    const status =
      row.outcome === 'proposal' ||
      row.outcome === 'insufficient-evidence' ||
      row.outcome === 'store-product'
        ? row.outcome
        : row.reason
          ? 'incomplete'
          : row.assigned === 1
            ? 'assigned'
            : 'pending'
    return [
      {
        caseId: row.caseId,
        evidenceRevision: row.evidenceRevision,
        lineNumber: row.line,
        name: row.name,
        page,
        status,
        // A reservation alone lets the click verify the native acceptance, without adding a new delivery.
        hasDelivery: row.assigned === 1 && row.reason !== 'native-rejected',
        recordedAt: typeof row.recordedAt === 'string' ? row.recordedAt : undefined
      }
    ]
  })
  const pending = db
    .prepare(`
    SELECT catalogue.status FROM supplierOrderCatalogueChanges AS awaiting
    LEFT JOIN supplierCatalogueImports AS catalogue ON catalogue.supplierId = awaiting.supplierId
    WHERE awaiting.supplierId = ? AND awaiting.orderId = ?
  `)
    .get(supplierId, proof.orderId)
  return {
    invoiceId: proof.invoiceId,
    orderId: proof.orderId,
    source: proof.source,
    sourceHash: proof.sourceHash,
    analysisHash: proof.analysisHash,
    status: !pending
      ? 'examined'
      : pending.status === 'complete' || pending.status === 'partial'
        ? 'waiting-for-review'
        : 'waiting-for-catalogue',
    entries,
    afterLine: rows.length > pageSize ? (entries.at(-1)?.lineNumber ?? null) : null
  }
}
