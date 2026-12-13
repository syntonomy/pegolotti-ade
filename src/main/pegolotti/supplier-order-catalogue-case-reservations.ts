import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { isAdmissibleAgentJournalMessageBody } from '../../shared/agent-session/journal/agent-session-journal-schemas'
import { agentSessionSendBodyFingerprint } from '../../shared/agent-session/requests/structured-agent-session-send-mutation'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import type Database from '../sqlite/sync-database'
import type {
  SupplierOrderCatalogueCaseDelivery,
  SupplierOrderCatalogueReviewSession
} from './supplier-order-catalogue-case-delivery'
import type { SupplierOrderCatalogueCaseRef } from './supplier-order-catalogue-cases'
import { readCurrentCase } from './supplier-order-catalogue-evidence'
import { readPendingCaseRefs } from './supplier-order-catalogue-case-results'

export function reserveNextSupplierOrderCatalogueCaseDelivery(
  db: Database,
  scope: readonly PegolottiLiveSupplierId[],
  destination: SupplierOrderCatalogueReviewSession,
  prompt: (ref: SupplierOrderCatalogueCaseRef) => string
) {
  const reserved = readReservedSupplierOrderCatalogueCaseRefs(db, scope, destination, 8)
  const ref =
    reserved.find((candidate) => readCurrentCase(db, candidate) !== null) ??
    readPendingCaseRefs(db, scope, 8, null, true).find(
      (candidate) => readCurrentCase(db, candidate) !== null
    )
  return ref ? reserveSupplierOrderCatalogueCaseDelivery(db, ref, destination, prompt(ref)) : null
}
import { initializeSupplierOrderCatalogueCaseRetries } from './supplier-order-catalogue-case-retries'
import { initializeSupplierOrderCataloguePublicationAttempts } from './supplier-order-catalogue-publication-attempts'

export type SupplierOrderCatalogueIncompleteReview = 'native-rejected' | 'turn-without-result'

export function initializeSupplierOrderCatalogueCaseDeliveries(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierOrderCatalogueCaseDeliveries (
      supplierId TEXT NOT NULL,
      caseId TEXT NOT NULL,
      evidenceRevision TEXT NOT NULL,
      botId TEXT NOT NULL,
      workspaceId TEXT NOT NULL,
      sessionId TEXT NOT NULL,
      callerKey TEXT NOT NULL,
      operationId TEXT NOT NULL UNIQUE,
      body TEXT NOT NULL CHECK(json_valid(body)),
      fingerprint TEXT NOT NULL,
      PRIMARY KEY (supplierId, caseId, evidenceRevision),
      FOREIGN KEY (supplierId, caseId) REFERENCES supplierOrderCatalogueCases (supplierId, caseId) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS supplierOrderCatalogueCaseDeliveriesBySession
      ON supplierOrderCatalogueCaseDeliveries (sessionId, botId, workspaceId);
    CREATE INDEX IF NOT EXISTS supplierOrderCatalogueCaseDeliveriesByOwner
      ON supplierOrderCatalogueCaseDeliveries (botId, workspaceId);
    CREATE TABLE IF NOT EXISTS supplierOrderCatalogueIncompleteReviews (
      operationId TEXT PRIMARY KEY,
      reason TEXT NOT NULL CHECK (reason IN ('native-rejected', 'turn-without-result')),
      recordedAt TEXT NOT NULL,
      FOREIGN KEY (operationId) REFERENCES supplierOrderCatalogueCaseDeliveries (operationId) ON DELETE CASCADE
    );
  `)
  initializeSupplierOrderCatalogueCaseRetries(db)
  initializeSupplierOrderCataloguePublicationAttempts(db)
}

export function parkSupplierOrderCatalogueReview(
  db: Database,
  operationId: string,
  reason: SupplierOrderCatalogueIncompleteReview
): boolean {
  const now = Date.now()
  const recordedAt = new Date(now).toISOString()
  const currentRetry = db
    .prepare('SELECT attempts FROM supplierOrderCatalogueCaseRetries WHERE operationId = ?')
    .get(operationId)
  const retryAt =
    now +
    Math.min(
      900_000,
      60_000 * 2 ** Math.min(Math.max(0, Number(currentRetry?.attempts ?? 1) - 1), 4)
    )
  const parkedRetry = db
    .prepare(`UPDATE supplierOrderCatalogueCaseRetries SET incompleteReason = ?, incompleteAt = ?, retryAt = ?
      WHERE operationId = ? AND incompleteReason IS NULL AND EXISTS (
        SELECT 1 FROM supplierOrderCatalogueCaseDeliveries AS delivery
        JOIN supplierOrderCatalogueCases AS entry ON entry.supplierId = delivery.supplierId
          AND entry.caseId = delivery.caseId AND entry.evidenceRevision = delivery.evidenceRevision
        WHERE delivery.operationId = supplierOrderCatalogueCaseRetries.previousOperationId AND entry.current = 1
          AND NOT EXISTS (SELECT 1 FROM supplierOrderCatalogueCaseResults AS result
            WHERE result.supplierId = delivery.supplierId AND result.caseId = delivery.caseId
              AND result.evidenceRevision = delivery.evidenceRevision))`)
    .run(reason, recordedAt, retryAt, operationId)
  return (
    parkedRetry.changes > 0 ||
    db
      .prepare(`INSERT INTO supplierOrderCatalogueIncompleteReviews (operationId, reason, recordedAt)
    SELECT delivery.operationId, ?, ? FROM supplierOrderCatalogueCaseDeliveries AS delivery
    JOIN supplierOrderCatalogueCases AS entry ON entry.supplierId = delivery.supplierId
      AND entry.caseId = delivery.caseId AND entry.evidenceRevision = delivery.evidenceRevision
    WHERE delivery.operationId = ? AND entry.current = 1
      AND NOT EXISTS (SELECT 1 FROM supplierOrderCatalogueCaseRetries AS retry
        WHERE retry.previousOperationId = delivery.operationId)
      AND NOT EXISTS (SELECT 1 FROM supplierOrderCatalogueCaseResults AS result
        WHERE result.supplierId = delivery.supplierId AND result.caseId = delivery.caseId
          AND result.evidenceRevision = delivery.evidenceRevision)
    ON CONFLICT (operationId) DO NOTHING`)
      .run(reason, recordedAt, operationId).changes > 0
  )
}

export function readSupplierOrderCatalogueCaseDelivery(
  db: Database,
  ref: SupplierOrderCatalogueCaseRef,
  initial = false
): SupplierOrderCatalogueCaseDelivery | null {
  const row = db
    .prepare(`SELECT botId, workspaceId, sessionId, callerKey, body, fingerprint,
      delivery.operationId AS initialOperationId,
      ${initial ? 'delivery.operationId' : 'coalesce(retry.operationId, delivery.operationId)'} AS operationId
    FROM supplierOrderCatalogueCaseDeliveries AS delivery
    LEFT JOIN supplierOrderCatalogueCaseRetries AS retry ON retry.previousOperationId = delivery.operationId
    WHERE delivery.supplierId = ? AND delivery.caseId = ? AND delivery.evidenceRevision = ?`)
    .get(ref.supplierId, ref.caseId, ref.evidenceRevision)
  if (!row) {
    return null
  }
  const { botId, workspaceId, sessionId, callerKey, operationId, initialOperationId, fingerprint } =
    row
  const body: unknown = JSON.parse(String(row.body))
  if (
    typeof botId !== 'string' ||
    typeof workspaceId !== 'string' ||
    typeof sessionId !== 'string' ||
    typeof callerKey !== 'string' ||
    typeof operationId !== 'string' ||
    typeof initialOperationId !== 'string' ||
    typeof fingerprint !== 'string' ||
    !isAdmissibleAgentJournalMessageBody(body) ||
    body.role !== 'user' ||
    fingerprint !== agentSessionSendBodyFingerprint(sessionId, body)
  ) {
    throw new Error('La réservation de ce message est illisible.')
  }
  return {
    ref,
    botId,
    workspaceId,
    sessionId,
    callerKey,
    operationId,
    fingerprint,
    body,
    ...(initialOperationId !== operationId && { retryOf: initialOperationId })
  }
}

export function isCurrentSupplierOrderCatalogueDelivery(
  db: Database,
  ref: SupplierOrderCatalogueCaseRef,
  operationId: string
): boolean {
  return Boolean(
    db
      .prepare(`SELECT 1 FROM supplierOrderCatalogueCaseDeliveries AS delivery
      JOIN supplierOrderCatalogueCases AS entry ON entry.supplierId = delivery.supplierId
        AND entry.caseId = delivery.caseId AND entry.evidenceRevision = delivery.evidenceRevision
      LEFT JOIN supplierOrderCatalogueIncompleteReviews AS parked ON parked.operationId = delivery.operationId
      LEFT JOIN supplierOrderCatalogueCaseRetries AS retry ON retry.previousOperationId = delivery.operationId
      WHERE delivery.supplierId = ? AND delivery.caseId = ? AND delivery.evidenceRevision = ?
        AND entry.current = 1 AND coalesce(retry.operationId, delivery.operationId) = ?
        AND CASE WHEN retry.operationId IS NULL THEN parked.operationId IS NULL ELSE retry.incompleteReason IS NULL END`)
      .get(ref.supplierId, ref.caseId, ref.evidenceRevision, operationId)
  )
}

const ORDER_CASES_PER_SESSION = 6

export function readLatestSupplierOrderCatalogueReviewSession(
  db: Database,
  botId: string,
  workspaceId: string
): string | null {
  // A full conversation hands new cases to a fresh one, keeping each agent context short.
  const row = db
    .prepare(`SELECT latest.sessionId, (SELECT count(*) FROM supplierOrderCatalogueCaseDeliveries AS delivery
      WHERE delivery.sessionId = latest.sessionId AND delivery.botId = latest.botId
        AND delivery.workspaceId = latest.workspaceId) AS deliveries
    FROM supplierOrderCatalogueCaseDeliveries AS latest
    WHERE latest.botId = ? AND latest.workspaceId = ? ORDER BY latest.rowid DESC LIMIT 1`)
    .get(botId, workspaceId)
  return typeof row?.sessionId === 'string' && Number(row.deliveries) < ORDER_CASES_PER_SESSION
    ? row.sessionId
    : null
}

export function ownsSupplierOrderCatalogueReviewSession(
  db: Database,
  { botId, workspaceId, sessionId }: SupplierOrderCatalogueReviewSession
): boolean {
  return Boolean(
    db
      .prepare(`SELECT 1 FROM supplierOrderCatalogueCaseDeliveries
    WHERE sessionId = ? AND botId = ? AND workspaceId = ? LIMIT 1`)
      .get(sessionId, botId, workspaceId)
  )
}

export function readReservedSupplierOrderCatalogueCaseRefs(
  db: Database,
  suppliers: readonly PegolottiLiveSupplierId[],
  { botId, workspaceId }: Pick<SupplierOrderCatalogueReviewSession, 'botId' | 'workspaceId'>,
  limit: number
): SupplierOrderCatalogueCaseRef[] {
  const parameters = suppliers.map(() => '?').join(', ')
  return db
    .prepare(`SELECT reserved.supplierId, reserved.caseId, reserved.evidenceRevision
    FROM supplierOrderCatalogueCaseDeliveries AS reserved
    JOIN supplierOrderCatalogueCases AS entry ON entry.supplierId = reserved.supplierId
      AND entry.caseId = reserved.caseId AND entry.evidenceRevision = reserved.evidenceRevision
    LEFT JOIN supplierOrderCatalogueCaseResults AS result ON result.supplierId = reserved.supplierId
      AND result.caseId = reserved.caseId AND result.evidenceRevision = reserved.evidenceRevision
    LEFT JOIN supplierOrderCatalogueIncompleteReviews AS incomplete ON incomplete.operationId = reserved.operationId
    LEFT JOIN supplierOrderCatalogueCaseRetries AS retry ON retry.previousOperationId = reserved.operationId
    WHERE reserved.botId = ? AND reserved.workspaceId = ? AND entry.current = 1
      AND result.caseId IS NULL AND reserved.supplierId IN (${parameters})
      AND CASE WHEN retry.operationId IS NULL THEN incomplete.operationId IS NULL ELSE retry.incompleteReason IS NULL END
    ORDER BY reserved.rowid LIMIT ?`)
    .all(botId, workspaceId, ...suppliers, limit)
    .flatMap(({ supplierId, caseId, evidenceRevision }) => {
      const known = suppliers.find((id) => id === supplierId)
      return known && typeof caseId === 'string' && typeof evidenceRevision === 'string'
        ? [{ supplierId: known, caseId, evidenceRevision }]
        : []
    })
}

export function reserveSupplierOrderCatalogueCaseDelivery(
  db: Database,
  ref: SupplierOrderCatalogueCaseRef,
  destination: SupplierOrderCatalogueReviewSession,
  prompt: string,
  now = Date.now()
): SupplierOrderCatalogueCaseDelivery | null {
  const { botId, workspaceId, sessionId } = destination
  if (!botId || !workspaceId || !sessionId || !prompt.trim()) {
    throw new Error('Ce dossier n’a pas de destinataire ou de message valide.')
  }
  const body: AgentJournalMessageItem = {
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text: prompt }],
    from: {
      kind: 'agent',
      orchestration: null,
      senders: [
        {
          name: 'Pegolotti',
          party: {
            address: 'pegolotti:order-case-review',
            terminalHandle: null,
            orcaSessionId: null
          }
        }
      ]
    }
  }
  db.prepare(`INSERT INTO supplierOrderCatalogueCaseDeliveries
      (supplierId, caseId, evidenceRevision, botId, workspaceId, sessionId, callerKey, operationId, body, fingerprint)
    SELECT entry.supplierId, entry.caseId, entry.evidenceRevision, ?, ?, ?, ?, ?, ?, ?
    FROM supplierOrderCatalogueCases AS entry
    WHERE entry.supplierId = ? AND entry.caseId = ? AND entry.evidenceRevision = ? AND entry.current = 1
      AND NOT EXISTS (SELECT 1 FROM supplierOrderCatalogueCaseResults AS result
        WHERE result.supplierId = entry.supplierId AND result.caseId = entry.caseId
        AND result.evidenceRevision = entry.evidenceRevision)
    ON CONFLICT (supplierId, caseId, evidenceRevision) DO NOTHING`).run(
    botId,
    workspaceId,
    sessionId,
    `pegolotti:order-case-review:${botId}`,
    mintAgentSessionOperationId(now),
    JSON.stringify(body),
    agentSessionSendBodyFingerprint(sessionId, body),
    ref.supplierId,
    ref.caseId,
    ref.evidenceRevision
  )
  return readSupplierOrderCatalogueCaseDelivery(db, ref)
}
