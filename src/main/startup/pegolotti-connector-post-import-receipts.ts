import { createHash } from 'node:crypto'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'

export function postImportRequestId(profileId: string, contract: string, key: unknown): string {
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([profileId, contract, key]))
    .digest('hex')
  return `pegolotti-post-import-${fingerprint}`
}

export function postImportCompleted(db: OrchestrationDb, requestId: string): boolean {
  return (
    db.getMutationReceipt(db.getOrCreateLocalMutationCallerFingerprint(), requestId)?.state ===
    'completed'
  )
}

/** Written only once a review send completed, so an interrupted send never hides the catalogue. */
export function recordPostImportReviewed(
  db: OrchestrationDb,
  reviewedId: string,
  sentRequestId: string
): void {
  const callerFingerprint = db.getOrCreateLocalMutationCallerFingerprint()
  if (postImportCompleted(db, reviewedId)) {
    return
  }
  db.discardPendingMutationReceipt(callerFingerprint, reviewedId)
  const identity = {
    callerFingerprint,
    requestId: reviewedId,
    method: 'pegolotti.postImportReviewed',
    payloadHash: sentRequestId
  }
  db.beginMutationReceipt(identity)
  db.completeMutationReceipt({ ...identity, receipt: JSON.stringify({ sentRequestId }) })
}
