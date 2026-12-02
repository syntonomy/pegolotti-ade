import { agentJournalSubmissionKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalSnapshot } from '../../shared/agent-session/journal/agent-session-journal-types'
import { agentSessionSendBodyFingerprint } from '../../shared/agent-session/requests/structured-agent-session-send-mutation'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { structuredAgentSessionSendTurn } from '../../shared/structured-agent-session-send-turn'
import type { SupplierOrderCatalogueCaseDelivery } from './supplier-order-catalogue-case-delivery'
import type { SupplierOrderCatalogueCase } from './supplier-order-catalogue-evidence'

type InvoiceProductProcessingRequest = {
  profileId: string
  supplierId: PegolottiLiveSupplierId
  invoiceId: string
  sourceHash: string
  caseId: string
  evidenceRevision: string
}

type ReconstructionProof = InvoiceProductProcessingRequest & {
  orderId: string
  accountKey: string | null
  invoicePage: number
  orderLine: number
}

export function resolveInvoiceProductProcessingTarget({
  request,
  reconstruction,
  currentScope,
  recipient,
  orderCase,
  delivery,
  journal
}: {
  request: InvoiceProductProcessingRequest
  reconstruction: ReconstructionProof | null
  currentScope: { profileId: string; accountKey: string | null; sourceHash: string }
  recipient: { botId: string; workspaceId: string; sessionId: string } | null
  orderCase: Pick<
    SupplierOrderCatalogueCase,
    'supplierId' | 'orderId' | 'caseId' | 'evidenceRevision' | 'source' | 'lineNumber'
  > | null
  delivery: SupplierOrderCatalogueCaseDelivery | null
  journal: Pick<AgentJournalSnapshot, 'sessionId' | 'items' | 'submissions'>
}) {
  const { profileId, supplierId, invoiceId, sourceHash, caseId, evidenceRevision } = request
  if (
    !reconstruction ||
    currentScope.profileId !== profileId ||
    currentScope.accountKey !== reconstruction.accountKey ||
    currentScope.sourceHash !== sourceHash ||
    reconstruction.profileId !== profileId ||
    reconstruction.supplierId !== supplierId ||
    reconstruction.invoiceId !== invoiceId ||
    reconstruction.sourceHash !== sourceHash ||
    reconstruction.caseId !== caseId ||
    reconstruction.evidenceRevision !== evidenceRevision ||
    !/^[a-f0-9]{64}$/u.test(sourceHash) ||
    reconstruction.orderId !== `invoice-${invoiceId}` ||
    orderCase?.supplierId !== supplierId ||
    orderCase.orderId !== reconstruction.orderId ||
    orderCase.caseId !== caseId ||
    orderCase.evidenceRevision !== evidenceRevision ||
    orderCase.source.kind !== 'invoice' ||
    orderCase.source.invoiceId !== invoiceId ||
    orderCase.source.page !== reconstruction.invoicePage ||
    orderCase.lineNumber !== reconstruction.orderLine ||
    delivery?.ref.supplierId !== supplierId ||
    delivery.ref.caseId !== caseId ||
    delivery.ref.evidenceRevision !== evidenceRevision ||
    recipient?.botId !== delivery.botId ||
    recipient.workspaceId !== delivery.workspaceId ||
    recipient.sessionId !== delivery.sessionId
  ) {
    return null
  }

  return resolveProductCaseJournalTarget(delivery, journal)
}

export function resolveProductCaseJournalTarget(
  delivery: SupplierOrderCatalogueCaseDelivery,
  journal: Pick<AgentJournalSnapshot, 'sessionId' | 'items' | 'submissions'>
) {
  const { operationId, fingerprint, sessionId, workspaceId } = delivery
  if (journal.sessionId !== sessionId) {
    return null
  }
  const attempts = journal.submissions.filter(
    ({ clientMessageId, queuedMessageId }) =>
      clientMessageId === operationId || queuedMessageId === operationId
  )
  const send = attempts.length === 1 ? attempts[0] : undefined
  if (
    send?.dispatchState !== 'accepted' ||
    send.origin !== 'host' ||
    send.payloadFingerprint !== fingerprint ||
    structuredAgentSessionSendTurn(journal, { clientMessageId: operationId, fingerprint }).kind !==
      'turn'
  ) {
    return null
  }

  const stableItemId = agentJournalSubmissionKey(send.clientMessageId)
  const prompt = journal.items.find(
    ({ itemId, body }) =>
      itemId === stableItemId &&
      body.kind === 'message' &&
      body.role === 'user' &&
      agentSessionSendBodyFingerprint(sessionId, body) === fingerprint
  )
  return prompt ? { sessionId, worktreeId: workspaceId, itemId: prompt.itemId } : null
}
