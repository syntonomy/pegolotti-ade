import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import type Database from '../sqlite/sync-database'
import type {
  SupplierOrderCatalogueCaseDelivery,
  SupplierOrderCatalogueReviewSession,
  SupplierOrderCatalogueRetryProof
} from './supplier-order-catalogue-case-delivery'
import type { SupplierOrderCatalogueCaseRef } from './supplier-order-catalogue-cases'
import { haveExactPublicationRefusals } from './supplier-order-catalogue-publication-attempts'

export function initializeSupplierOrderCatalogueCaseRetries(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierOrderCatalogueCaseRetries (
      previousOperationId TEXT PRIMARY KEY REFERENCES supplierOrderCatalogueCaseDeliveries(operationId) ON DELETE CASCADE,
      operationId TEXT NOT NULL UNIQUE,
      previousTurnItemId TEXT NOT NULL,
      previousTurnId TEXT NOT NULL,
      previousFence INTEGER NOT NULL,
      previousCompletedAt INTEGER NOT NULL,
      reservedAt TEXT NOT NULL,
      incompleteReason TEXT CHECK (incompleteReason IN ('native-rejected', 'turn-without-result')),
      incompleteAt TEXT
    );
  `)
}

const sharedEligibility = `
  entry.current = 1 AND result.caseId IS NULL AND parked.reason = 'turn-without-result'
  AND retry.operationId IS NULL AND product.productId IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM restaurantProductProposalSets AS proposal
    WHERE proposal.productId = product.productId)`

const retryEligibilityJoins = `
  JOIN supplierOrderCatalogueCases AS entry ON entry.supplierId = delivery.supplierId
    AND entry.caseId = delivery.caseId AND entry.evidenceRevision = delivery.evidenceRevision
  JOIN supplierOrderCatalogueIncompleteReviews AS parked ON parked.operationId = delivery.operationId
  JOIN restaurantPurchaseProductKeys AS product ON product.supplierId = entry.supplierId
    AND product.identity = json_extract(entry.evidenceJson, '$.purchaseIdentity')
  LEFT JOIN supplierOrderCatalogueCaseResults AS result ON result.supplierId = delivery.supplierId
    AND result.caseId = delivery.caseId AND result.evidenceRevision = delivery.evidenceRevision
  LEFT JOIN supplierOrderCatalogueCaseRetries AS retry ON retry.previousOperationId = delivery.operationId`

export function readSupplierOrderCatalogueRetryRefs(
  db: Database,
  suppliers: readonly PegolottiLiveSupplierId[],
  { botId, workspaceId, sessionId }: SupplierOrderCatalogueReviewSession,
  after: string | null,
  limit: number
): SupplierOrderCatalogueCaseRef[] {
  return db
    .prepare(`SELECT delivery.supplierId, delivery.caseId, delivery.evidenceRevision
    FROM supplierOrderCatalogueCaseDeliveries AS delivery ${retryEligibilityJoins}
    WHERE ${sharedEligibility} AND delivery.botId = ? AND delivery.workspaceId = ? AND delivery.sessionId = ?
      AND delivery.caseId > ? AND delivery.supplierId IN (${suppliers.map(() => '?').join(', ')})
    ORDER BY delivery.caseId LIMIT ?`)
    .all(botId, workspaceId, sessionId, after ?? '', ...suppliers, limit)
    .flatMap(({ supplierId, caseId, evidenceRevision }) => {
      const supplier = suppliers.find((id) => id === supplierId)
      return supplier && typeof caseId === 'string' && typeof evidenceRevision === 'string'
        ? [{ supplierId: supplier, caseId, evidenceRevision }]
        : []
    })
}

export function reserveSupplierOrderCatalogueRetry(
  db: Database,
  original: SupplierOrderCatalogueCaseDelivery,
  proof: SupplierOrderCatalogueRetryProof
): void {
  if (!haveExactPublicationRefusals(db, original, proof)) {
    return
  }
  const { ref, operationId, botId, workspaceId, sessionId, fingerprint } = original
  const now = Date.now()
  db.prepare(`INSERT INTO supplierOrderCatalogueCaseRetries (previousOperationId, operationId,
      previousTurnItemId, previousTurnId, previousFence, previousCompletedAt, reservedAt)
    SELECT delivery.operationId, ?, ?, ?, ?, ?, ?
    FROM supplierOrderCatalogueCaseDeliveries AS delivery ${retryEligibilityJoins}
    WHERE ${sharedEligibility} AND delivery.operationId = ? AND delivery.supplierId = ?
      AND delivery.caseId = ? AND delivery.evidenceRevision = ? AND delivery.botId = ?
      AND delivery.workspaceId = ? AND delivery.sessionId = ? AND delivery.fingerprint = ?
    ON CONFLICT(previousOperationId) DO NOTHING`).run(
    mintAgentSessionOperationId(now),
    proof.turnItemId,
    proof.turnId,
    proof.fence,
    proof.completedAt,
    new Date(now).toISOString(),
    operationId,
    ref.supplierId,
    ref.caseId,
    ref.evidenceRevision,
    botId,
    workspaceId,
    sessionId,
    fingerprint
  )
}
