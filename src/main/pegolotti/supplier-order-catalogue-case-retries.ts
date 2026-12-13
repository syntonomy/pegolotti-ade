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
  const columns = db.prepare('PRAGMA table_info(supplierOrderCatalogueCaseRetries)').all()
  for (const [name, definition] of [
    ['attempts', 'INTEGER NOT NULL DEFAULT 1'],
    ['retryAt', 'INTEGER NOT NULL DEFAULT 0'],
    ['history', "TEXT NOT NULL DEFAULT '[]'"]
  ]) {
    if (!columns.some((column) => column.name === name)) {
      db.exec(`ALTER TABLE supplierOrderCatalogueCaseRetries ADD COLUMN ${name} ${definition}`)
    }
  }
}

// Past this, the case stays listed as incomplete until its evidence changes.
const MAX_ORDER_CATALOGUE_CASE_RETRIES = 5

const sharedEligibility = `
  entry.current = 1 AND result.caseId IS NULL AND (product.productId IS NOT NULL
    OR coalesce(json_array_length(entry.evidenceJson, '$.storeCandidates'), 0) > 0)
  AND CASE WHEN retry.operationId IS NULL THEN parked.reason ELSE retry.incompleteReason END = 'turn-without-result'
  AND coalesce(retry.attempts, 0) < ${MAX_ORDER_CATALOGUE_CASE_RETRIES}
`

const retryEligibilityJoins = `
  JOIN supplierOrderCatalogueCases AS entry ON entry.supplierId = delivery.supplierId
    AND entry.caseId = delivery.caseId AND entry.evidenceRevision = delivery.evidenceRevision
  JOIN supplierOrderCatalogueIncompleteReviews AS parked ON parked.operationId = delivery.operationId
  LEFT JOIN restaurantPurchaseProductKeys AS product ON product.supplierId = entry.supplierId
    AND product.identity = json_extract(entry.evidenceJson, '$.purchaseIdentity')
  LEFT JOIN supplierOrderCatalogueCaseResults AS result ON result.supplierId = delivery.supplierId
    AND result.caseId = delivery.caseId AND result.evidenceRevision = delivery.evidenceRevision
  LEFT JOIN supplierOrderCatalogueCaseRetries AS retry ON retry.previousOperationId = delivery.operationId`

export type SupplierOrderCatalogueRetryRef = SupplierOrderCatalogueCaseRef & { notBefore?: number }

/** A retry continues in the conversation of its original delivery, whichever session that was. */
export function readSupplierOrderCatalogueRetryRefs(
  db: Database,
  suppliers: readonly PegolottiLiveSupplierId[],
  { botId, workspaceId }: SupplierOrderCatalogueReviewSession,
  after: string | null,
  limit: number
): SupplierOrderCatalogueRetryRef[] {
  return db
    .prepare(`SELECT delivery.supplierId, delivery.caseId, delivery.evidenceRevision, coalesce(retry.retryAt, 0) AS retryAt
    FROM supplierOrderCatalogueCaseDeliveries AS delivery ${retryEligibilityJoins}
    WHERE ${sharedEligibility} AND delivery.botId = ? AND delivery.workspaceId = ?
      AND delivery.caseId > ? AND delivery.supplierId IN (${suppliers.map(() => '?').join(', ')})
    ORDER BY delivery.caseId LIMIT ?`)
    .all(botId, workspaceId, after ?? '', ...suppliers, limit)
    .flatMap(({ supplierId, caseId, evidenceRevision, retryAt }) => {
      const supplier = suppliers.find((id) => id === supplierId)
      return supplier && typeof caseId === 'string' && typeof evidenceRevision === 'string'
        ? [
            {
              supplierId: supplier,
              caseId,
              evidenceRevision,
              ...(Number(retryAt) > 0 && { notBefore: Number(retryAt) })
            }
          ]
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
  const rootOperationId = original.retryOf ?? operationId
  const now = Date.now()
  db.prepare(`INSERT INTO supplierOrderCatalogueCaseRetries (previousOperationId, operationId,
      previousTurnItemId, previousTurnId, previousFence, previousCompletedAt, reservedAt)
    SELECT delivery.operationId, ?, ?, ?, ?, ?, ?
    FROM supplierOrderCatalogueCaseDeliveries AS delivery ${retryEligibilityJoins}
    WHERE ${sharedEligibility} AND delivery.operationId = ? AND coalesce(retry.operationId, delivery.operationId) = ?
      AND coalesce(retry.retryAt, 0) <= ? AND delivery.supplierId = ?
      AND delivery.caseId = ? AND delivery.evidenceRevision = ? AND delivery.botId = ?
      AND delivery.workspaceId = ? AND delivery.sessionId = ? AND delivery.fingerprint = ?
    ON CONFLICT(previousOperationId) DO UPDATE SET
      history = json_insert(supplierOrderCatalogueCaseRetries.history, '$[#]', json_object(
        'operationId', supplierOrderCatalogueCaseRetries.operationId,
        'previousTurnItemId', supplierOrderCatalogueCaseRetries.previousTurnItemId,
        'previousTurnId', supplierOrderCatalogueCaseRetries.previousTurnId,
        'previousFence', supplierOrderCatalogueCaseRetries.previousFence,
        'previousCompletedAt', supplierOrderCatalogueCaseRetries.previousCompletedAt,
        'reservedAt', supplierOrderCatalogueCaseRetries.reservedAt,
        'incompleteReason', supplierOrderCatalogueCaseRetries.incompleteReason,
        'incompleteAt', supplierOrderCatalogueCaseRetries.incompleteAt)),
      operationId = excluded.operationId, previousTurnItemId = excluded.previousTurnItemId,
      previousTurnId = excluded.previousTurnId, previousFence = excluded.previousFence,
      previousCompletedAt = excluded.previousCompletedAt, reservedAt = excluded.reservedAt,
      attempts = supplierOrderCatalogueCaseRetries.attempts + 1, retryAt = 0,
      incompleteReason = NULL, incompleteAt = NULL
    WHERE supplierOrderCatalogueCaseRetries.operationId = ?`).run(
    mintAgentSessionOperationId(now),
    proof.turnItemId,
    proof.turnId,
    proof.fence,
    proof.completedAt,
    new Date(now).toISOString(),
    rootOperationId,
    operationId,
    now,
    ref.supplierId,
    ref.caseId,
    ref.evidenceRevision,
    botId,
    workspaceId,
    sessionId,
    fingerprint,
    operationId
  )
}
