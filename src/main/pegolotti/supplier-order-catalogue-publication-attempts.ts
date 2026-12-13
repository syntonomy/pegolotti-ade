import type Database from '../sqlite/sync-database'
import type {
  SupplierOrderCatalogueCaseDelivery,
  SupplierOrderCatalogueRetryProof
} from './supplier-order-catalogue-case-delivery'
import type { OrderCataloguePublicationRefusal } from './supplier-order-catalogue-proposal-evidence'

export type SupplierOrderCataloguePublicationCall = {
  callId: string
  turnId: string
  turnItemId: string
  fence: number
}

export function initializeSupplierOrderCataloguePublicationAttempts(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierOrderCataloguePublicationAttempts (
      operationId TEXT NOT NULL, callId TEXT NOT NULL,
      supplierId TEXT NOT NULL, caseId TEXT NOT NULL, evidenceRevision TEXT NOT NULL,
      botId TEXT NOT NULL, workspaceId TEXT NOT NULL, sessionId TEXT NOT NULL,
      turnId TEXT NOT NULL, turnItemId TEXT NOT NULL, fence INTEGER NOT NULL,
      openedAt INTEGER NOT NULL, refusedAt INTEGER, refusal TEXT,
      PRIMARY KEY (operationId, callId),
      FOREIGN KEY (supplierId, caseId) REFERENCES supplierOrderCatalogueCases(supplierId, caseId) ON DELETE CASCADE,
      CHECK ((refusedAt IS NULL AND refusal IS NULL) OR (refusedAt IS NOT NULL
        AND refusal IS NOT NULL AND json_valid(refusal) AND refusedAt >= openedAt))
    );
  `)
}

export function writeSupplierOrderCataloguePublicationAttempt(
  db: Database,
  delivery: SupplierOrderCatalogueCaseDelivery,
  call: SupplierOrderCataloguePublicationCall,
  refusal?: OrderCataloguePublicationRefusal
): boolean {
  const { operationId, ref, botId, workspaceId, sessionId } = delivery
  const { callId, turnId, turnItemId, fence } = call
  const origin = [
    operationId,
    callId,
    ref.supplierId,
    ref.caseId,
    ref.evidenceRevision,
    botId,
    workspaceId,
    sessionId,
    turnId,
    turnItemId,
    fence
  ]
  if (refusal && !('stage' in refusal)) {
    return (
      Number(
        db
          .prepare(`
      UPDATE supplierOrderCataloguePublicationAttempts SET refusedAt = ?, refusal = ?
      WHERE operationId = ? AND callId = ? AND supplierId = ? AND caseId = ? AND evidenceRevision = ?
        AND botId = ? AND workspaceId = ? AND sessionId = ? AND turnId = ? AND turnItemId = ? AND fence = ?
        AND refusedAt IS NULL AND refusal IS NULL
    `)
          .run(Date.now(), JSON.stringify(refusal), ...origin).changes
      ) === 1
    )
  }
  const openedAt = Date.now()
  return (
    Number(
      db
        .prepare(`
    INSERT INTO supplierOrderCataloguePublicationAttempts (
      operationId, callId, supplierId, caseId, evidenceRevision, botId, workspaceId, sessionId,
      turnId, turnItemId, fence, openedAt, refusedAt, refusal)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(operationId, callId) DO NOTHING
  `)
        .run(
          ...origin,
          openedAt,
          refusal ? openedAt : null,
          refusal ? JSON.stringify(refusal) : null
        ).changes
    ) === 1
  )
}

export function haveExactPublicationRefusals(
  db: Database,
  original: SupplierOrderCatalogueCaseDelivery,
  proof: SupplierOrderCatalogueRetryProof
): boolean {
  const { ref, botId, workspaceId, sessionId, operationId } = original
  const { turnId, turnItemId, fence, completedAt, publicationCallIds } = proof
  const calls = new Set(publicationCallIds)
  const legacy = new Set(proof.legacyExistingProposalCallIds ?? [])
  if (calls.size !== publicationCallIds.length || [...legacy].some((call) => !calls.has(call))) {
    return false
  }
  const rows = db
    .prepare(`SELECT callId,
    CASE WHEN supplierId = ? AND caseId = ? AND evidenceRevision = ? AND botId = ?
      AND workspaceId = ? AND sessionId = ? AND turnId = ? AND turnItemId = ? AND fence = ?
      AND ((refusedAt IS NOT NULL AND refusedAt <= ?
        AND json_extract(refusal, '$.kind') = 'refused-before-publication')
        OR (refusedAt IS NULL AND refusal IS NULL AND callId IN (SELECT value FROM json_each(?))))
    THEN 1 ELSE 0 END AS verified
    FROM supplierOrderCataloguePublicationAttempts WHERE operationId = ?`)
    .all(
      ref.supplierId,
      ref.caseId,
      ref.evidenceRevision,
      botId,
      workspaceId,
      sessionId,
      turnId,
      turnItemId,
      fence,
      completedAt,
      JSON.stringify([...legacy]),
      operationId
    )
  return (
    rows.length === calls.size &&
    rows.every(
      ({ callId, verified }) => typeof callId === 'string' && calls.has(callId) && verified === 1
    )
  )
}
