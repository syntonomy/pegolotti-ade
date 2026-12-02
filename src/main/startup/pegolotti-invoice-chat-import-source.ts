import {
  agentJournalSubmissionKey,
  parseAgentJournalItemKey
} from '../../shared/agent-session/journal/agent-session-journal-item-key'
import { isRootAgentJournalItem } from '../../shared/agent-session/journal/agent-session-journal-producer'
import type { InvoiceChatAttachmentOwner } from '../../shared/pegolotti-invoice-chat-attachment'
import {
  invoiceChatImportCandidateSchema,
  type InvoiceChatImportCandidate,
  type InvoiceChatImportMessage
} from '../../shared/pegolotti-invoice-chat-import'
import type { JournalSqlReads } from '../native-chat/agent-session-journal/journal-sql-reads'

type InvoiceJournal = Pick<JournalSqlReads, 'itemDetail' | 'invoiceChatAttachment'>

export async function readInvoiceChatImportSource(
  journal: InvoiceJournal,
  target: InvoiceChatAttachmentOwner,
  clientMessageId: string,
  expectedRevision?: number
): Promise<InvoiceChatImportCandidate | null> {
  const itemId = agentJournalSubmissionKey(clientMessageId)
  const item = await journal.itemDetail(itemId)
  if (
    !item ||
    item.itemId !== itemId ||
    (expectedRevision !== undefined && item.revision !== expectedRevision) ||
    !isRootAgentJournalItem(item) ||
    item.body.kind !== 'message' ||
    item.body.role !== 'user' ||
    item.body.from
  ) {
    return null
  }
  const proof = await journal.invoiceChatAttachment({
    profileId: target.profileId,
    workspaceId: target.workspaceId,
    clientMessageId,
    expectedRevision: item.revision
  })
  if (
    !proof ||
    proof.profileId !== target.profileId ||
    proof.workspaceId !== target.workspaceId ||
    proof.sessionId !== target.sessionId ||
    proof.itemId !== itemId ||
    proof.itemRevision !== item.revision
  ) {
    return null
  }
  return invoiceChatImportCandidateSchema.parse({
    profileId: target.profileId,
    workspaceId: target.workspaceId,
    sessionId: target.sessionId,
    kind: 'invoice-chat-import',
    clientMessageId,
    expectedRevision: proof.itemRevision,
    fileName: proof.name,
    sourceHash: proof.sourceHash
  })
}

export async function readInvoiceChatImportFromMessage(
  journal: InvoiceJournal,
  message: InvoiceChatImportMessage
): Promise<InvoiceChatImportCandidate | null> {
  const identity = parseAgentJournalItemKey(message.itemId)
  if (
    identity?.provider !== 'orca' ||
    identity.clientMessageId.length > 256 ||
    agentJournalSubmissionKey(identity.clientMessageId) !== message.itemId
  ) {
    return null
  }
  return readInvoiceChatImportSource(
    journal,
    message,
    identity.clientMessageId,
    message.expectedRevision
  )
}
