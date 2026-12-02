import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import { isRootAgentJournalItem } from '../../../shared/agent-session/journal/agent-session-journal-producer'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { agentSessionSendBodyFingerprint } from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import type { InvoiceChatAttachmentProof } from '../agent-session-attachments/pegolotti-invoice-attachment-proof'
import { readJournalDomainSubmissionAttempt } from './journal-domain-submission-records'
import type { JournalSqlScope } from './journal-sql-scope'

export type InvoiceChatAttachmentRead = {
  profileId: string
  workspaceId: string
  clientMessageId: string
  expectedRevision: number
}

export type ReadInvoiceChatAttachment = Omit<InvoiceChatAttachmentProof, 'grantId'> & {
  itemId: string
  itemRevision: number
}

export function readJournalInvoiceAttachment(
  scope: JournalSqlScope,
  request: InvoiceChatAttachmentRead
): ReadInvoiceChatAttachment | null {
  const attempt = readJournalDomainSubmissionAttempt(
    scope.db,
    scope,
    request.clientMessageId,
    false
  )
  const proof = attempt?.admission.invoiceAttachment
  const submission = attempt?.submission
  const itemId = agentJournalSubmissionKey(request.clientMessageId)
  if (
    !proof ||
    !attempt ||
    !submission ||
    !attempt.admittedPersonal ||
    attempt.admission.sourcePlacement?.itemId !== itemId ||
    proof.profileId !== request.profileId ||
    proof.workspaceId !== request.workspaceId ||
    proof.sessionId !== scope.sessionId ||
    submission.origin !== 'client' ||
    submission.source?.kind !== 'user' ||
    submission.dispatchState !== 'accepted' ||
    submission.recovered
  ) {
    return null
  }
  const row = scope.db
    .prepare(`SELECT payload_json FROM journal_items
      WHERE session_id=? AND epoch=? AND item_id=? AND revision=? AND hidden=0
        AND EXISTS(SELECT 1 FROM agent_session_attachment_claims WHERE upload_id=? AND session_id=?)`)
    .get(...scope.prefix, itemId, request.expectedRevision, proof.uploadId, scope.sessionId)
  if (!row) {
    return null
  }
  const item = scope.decode<AgentJournalRenderItem>(row.payload_json)
  if (
    !isRootAgentJournalItem(item) ||
    item.body.kind !== 'message' ||
    item.body.role !== 'user' ||
    item.body.from ||
    agentSessionSendBodyFingerprint(scope.sessionId, item.body) !== submission.payloadFingerprint
  ) {
    return null
  }
  const { grantId: _grantId, ...source } = proof
  return { ...source, itemId, itemRevision: item.revision }
}
