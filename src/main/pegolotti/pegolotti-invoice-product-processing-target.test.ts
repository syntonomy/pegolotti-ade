import { expect, it } from 'vitest'
import type {
  AgentJournalMessageItem,
  AgentJournalRenderItem
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { agentSessionSendBodyFingerprint } from '../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { resolveInvoiceProductProcessingTarget } from './pegolotti-invoice-product-processing-target'

const recipient = {
  botId: 'products',
  sessionId: 'products-review',
  workspaceId: 'folder:products'
}
const body = {
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text: 'Examine le rapprochement en cours.' }]
} satisfies AgentJournalMessageItem

function proofFixture() {
  const ref = {
    supplierId: 'metro',
    caseId: 'case-exact',
    evidenceRevision: 'revision-exact'
  } as const
  const request = {
    ...ref,
    profileId: 'restaurant',
    invoiceId: 'stored-pdf',
    sourceHash: 'a'.repeat(64)
  }
  const delivery = {
    ...recipient,
    ref,
    body,
    operationId: 'second-operation',
    callerKey: 'managed-products',
    fingerprint: agentSessionSendBodyFingerprint(recipient.sessionId, body)
  }
  const submitted = (clientMessageId: string, queuedMessageId: string) => ({
    clientMessageId,
    queuedMessageId,
    dispatchState: 'accepted' as const,
    origin: 'host' as const,
    payloadFingerprint: delivery.fingerprint,
    fence: 7,
    providerItemId: null,
    reason: null,
    submittedAt: 1,
    resolvedAt: 2
  })
  const sent = (itemId: string, sequence: number): AgentJournalRenderItem => ({
    itemId,
    sequence,
    observedAt: 100,
    revision: 1,
    body
  })
  const turn = (itemId: string, userItemId: string, sequence: number): AgentJournalRenderItem => ({
    itemId,
    sequence,
    observedAt: 110,
    revision: 1,
    body: { kind: 'turn', turnId: itemId, userItemId, state: 'completed', outcome: 'success' }
  })
  return {
    request,
    reconstruction: {
      ...request,
      orderId: 'invoice-stored-pdf',
      accountKey: 'supplier-account',
      invoicePage: 2,
      orderLine: 3
    },
    currentScope: {
      profileId: 'restaurant',
      accountKey: 'supplier-account',
      sourceHash: 'a'.repeat(64)
    },
    recipient,
    delivery,
    orderCase: {
      ...ref,
      orderId: 'invoice-stored-pdf',
      lineNumber: 3,
      source: { kind: 'invoice', invoiceId: 'stored-pdf', page: 2, date: '2026-01-05' }
    },
    journal: {
      sessionId: recipient.sessionId,
      items: [
        sent('orca:first-send', 1),
        turn('first-turn', 'orca:first-send', 2),
        sent('orca:second-send', 3),
        turn('second-turn', 'orca:second-send', 4)
      ],
      submissions: [
        submitted('first-send', 'first-operation'),
        submitted('second-send', 'second-operation')
      ]
    }
  } satisfies Parameters<typeof resolveInvoiceProductProcessingTarget>[0]
}

it('opens the native message of the exact reconstructed invoice line, even when another operation has the same wording', () => {
  expect(resolveInvoiceProductProcessingTarget(proofFixture())).toEqual({
    sessionId: 'products-review',
    worktreeId: 'folder:products',
    itemId: 'orca:second-send'
  })
})

it('withholds an exact link for another PDF version, case revision, or shared turn', () => {
  const evidence = proofFixture()
  expect(
    resolveInvoiceProductProcessingTarget({
      ...evidence,
      currentScope: { ...evidence.currentScope, sourceHash: 'b'.repeat(64) }
    })
  ).toBeNull()
  expect(
    resolveInvoiceProductProcessingTarget({
      ...evidence,
      request: { ...evidence.request, evidenceRevision: 'other-revision' }
    })
  ).toBeNull()
  expect(
    resolveInvoiceProductProcessingTarget({
      ...evidence,
      journal: {
        ...evidence.journal,
        submissions: evidence.journal.submissions.map((submission) =>
          submission.clientMessageId === 'first-send'
            ? { ...submission, answeredInTurn: { turnItemId: 'second-turn', via: 'steer' } }
            : submission
        )
      }
    })
  ).toBeNull()
})
