import {
  formatOrcaSessionAddress,
  type OrcaSessionId
} from '../../shared/agent-session/identity/orca-session-address'
import { agentJournalSubmissionKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalSnapshot } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { PegolottiInvoiceDelegationLink } from '../../shared/pegolotti-invoice-delegation-link'
import type { DispatchContextRow, TaskRow } from '../runtime/orchestration/db/orchestration-records'

// The issuing native tool supplies the scope and marker. The renderer only names this receipt.
export type InvoiceDelegationBinding = {
  profileId: string
  runId: string
  taskId: string
  dispatchId: string
  marker: string
  operationId: string
  coordinatorSessionId: OrcaSessionId
  recipientRootSessionId: OrcaSessionId
  recipientSessionId: OrcaSessionId
  recipientWorktreeId: string
}

type InvoiceDelegationRequest = Pick<
  InvoiceDelegationBinding,
  'profileId' | 'runId' | 'taskId' | 'dispatchId'
>

type NativeInvoiceTask = Pick<TaskRow, 'id' | 'run_id' | 'spec'>
type NativeInvoiceDispatch = Pick<
  DispatchContextRow,
  | 'id'
  | 'run_id'
  | 'task_id'
  | 'creator_orca_session_id'
  | 'assignee_orca_session_id'
  | 'creator_pane_key'
  | 'assignee_pane_key'
  | 'host_scope'
>

export function resolveInvoiceDelegationJournalTarget({
  request,
  binding,
  task,
  dispatch,
  journal
}: {
  request: InvoiceDelegationRequest
  binding: InvoiceDelegationBinding
  task: NativeInvoiceTask | undefined
  dispatch: NativeInvoiceDispatch | undefined
  journal: Pick<AgentJournalSnapshot, 'sessionId' | 'items' | 'submissions'>
}): PegolottiInvoiceDelegationLink | null {
  const { profileId, runId, taskId, dispatchId, coordinatorSessionId, recipientSessionId } = binding
  if (
    request.profileId !== profileId ||
    request.runId !== runId ||
    request.taskId !== taskId ||
    request.dispatchId !== dispatchId ||
    task?.id !== taskId ||
    task.run_id !== runId ||
    !task.spec.startsWith(`${binding.marker}\n`) ||
    dispatch?.id !== dispatchId ||
    dispatch.run_id !== runId ||
    dispatch.task_id !== taskId ||
    dispatch.assignee_orca_session_id !== binding.recipientRootSessionId ||
    dispatch.creator_orca_session_id !== coordinatorSessionId ||
    dispatch.creator_pane_key !== null ||
    dispatch.assignee_pane_key !== null ||
    dispatch.host_scope !== null ||
    binding.recipientRootSessionId === coordinatorSessionId ||
    journal.sessionId !== recipientSessionId
  ) {
    return null
  }

  const submissions = journal.submissions.filter(
    ({ clientMessageId, queuedMessageId, dispatchState, origin, source }) =>
      (clientMessageId === binding.operationId || queuedMessageId === binding.operationId) &&
      dispatchState === 'accepted' &&
      origin === 'host' &&
      source?.kind === 'agent'
  )
  const submission = submissions.length === 1 ? submissions[0] : undefined
  if (!submission) {
    return null
  }

  const candidateIds = [
    agentJournalSubmissionKey(submission.clientMessageId),
    submission.providerItemId
  ]
  for (const candidateId of candidateIds) {
    const item = candidateId && journal.items.find(({ itemId }) => itemId === candidateId)
    if (!item || item.body.kind !== 'message' || item.body.role !== 'user') {
      continue
    }
    const from = item.body.from
    const source = from?.orchestration
    const sender = from?.senders.length === 1 ? from.senders[0] : undefined
    if (
      source?.message === 'task' &&
      source.runId === runId &&
      source.taskId === taskId &&
      source.dispatchId === dispatchId &&
      sender?.relation === 'coordinator' &&
      sender.party.orcaSessionId === coordinatorSessionId &&
      sender.party.address === formatOrcaSessionAddress(coordinatorSessionId) &&
      sender.party.terminalHandle === null &&
      sender.host === undefined
    ) {
      return {
        sessionId: recipientSessionId,
        worktreeId: binding.recipientWorktreeId,
        itemId: item.itemId
      }
    }
  }
  return null
}
