import { expect, it } from 'vitest'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../shared/agent-session/journal/agent-session-journal-types'
import {
  resolveInvoiceDelegationJournalTarget,
  type InvoiceDelegationBinding
} from './pegolotti-invoice-delegation-target'

const coordinator = createOrcaSessionId(() => 'e68ac866-a5c1-47fa-86b0-b34ed7d43f8d')
const specialist = createOrcaSessionId(() => '25d15038-a4f7-4cde-9816-a313b4dc4e7c')

function fixture(taskId: string, dispatchId: string, operationId: string) {
  const binding = {
    profileId: 'restaurant',
    runId: 'run-1',
    taskId,
    dispatchId,
    operationId,
    marker: 'Pegolotti Factures · route attestée',
    coordinatorSessionId: coordinator,
    recipientRootSessionId: specialist,
    recipientSessionId: specialist,
    recipientWorktreeId: 'folder:invoices-home'
  } satisfies InvoiceDelegationBinding
  const task = {
    id: taskId,
    run_id: 'run-1',
    spec: 'Pegolotti Factures · route attestée\nLire les factures.'
  }
  const dispatch = {
    id: dispatchId,
    run_id: 'run-1',
    task_id: taskId,
    creator_orca_session_id: coordinator,
    assignee_orca_session_id: specialist,
    creator_pane_key: null,
    assignee_pane_key: null,
    host_scope: null
  }
  const send: AgentJournalSubmission = {
    clientMessageId: `sent-${operationId}`,
    queuedMessageId: operationId,
    origin: 'host',
    source: { kind: 'agent' },
    fence: 1,
    payloadFingerprint: 'body-fingerprint',
    dispatchState: 'accepted',
    providerItemId: `claude:provider:echo-${operationId}`,
    reason: null,
    submittedAt: 1,
    resolvedAt: 2
  }
  const item: AgentJournalRenderItem = {
    itemId: `orca:sent-${operationId}`,
    revision: 2,
    sequence: 5,
    observedAt: 2,
    body: {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: 'Lire les factures.' }],
      from: {
        kind: 'agent',
        senders: [
          {
            relation: 'coordinator',
            name: 'Assistant Pegolotti',
            party: {
              address: 'orca_session_id:e68ac866-a5c1-47fa-86b0-b34ed7d43f8d',
              terminalHandle: null,
              orcaSessionId: coordinator
            }
          }
        ],
        orchestration: { message: 'task', runId: 'run-1', taskId, dispatchId }
      }
    }
  }
  return {
    request: { profileId: 'restaurant', runId: 'run-1', taskId, dispatchId },
    binding,
    task,
    dispatch,
    journal: { sessionId: specialist, submissions: [send], items: [item] }
  }
}

it('uses the precise handoff even when the same recipient received an identical instruction twice', () => {
  const first = fixture('task-1', 'dispatch-1', 'operation-1')
  const second = fixture('task-2', 'dispatch-2', 'operation-2')
  const journal = {
    sessionId: specialist,
    submissions: [...second.journal.submissions, ...first.journal.submissions],
    items: [...second.journal.items, ...first.journal.items]
  }

  expect(resolveInvoiceDelegationJournalTarget({ ...first, journal })).toEqual({
    sessionId: '25d15038-a4f7-4cde-9816-a313b4dc4e7c',
    worktreeId: 'folder:invoices-home',
    itemId: 'orca:sent-operation-1'
  })
  expect(resolveInvoiceDelegationJournalTarget({ ...second, journal })?.itemId).toBe(
    'orca:sent-operation-2'
  )
  expect(resolveInvoiceDelegationJournalTarget({ ...first, journal: second.journal })).toBeNull()
})

it('refuses a foreign scope, another native assignment and a client-origin duplicate', () => {
  const evidence = fixture('task-1', 'dispatch-1', 'operation-1')
  expect(
    resolveInvoiceDelegationJournalTarget({
      ...evidence,
      request: { ...evidence.request, profileId: 'another-restaurant' }
    })
  ).toBeNull()
  expect(
    resolveInvoiceDelegationJournalTarget({
      ...evidence,
      dispatch: { ...evidence.dispatch, id: 'other-assignment' }
    })
  ).toBeNull()
  expect(
    resolveInvoiceDelegationJournalTarget({
      ...evidence,
      journal: {
        ...evidence.journal,
        submissions: evidence.journal.submissions.map((entry) => ({ ...entry, origin: 'client' }))
      }
    })
  ).toBeNull()
})
