import type { AgentJournalSnapshot } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionConversationView } from '../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import type { Bot } from '../../shared/bot-types'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import {
  hasPegolottiSupplierReadAccess,
  isPegolottiInvoicesAssistant
} from '../../shared/bots/pegolotti-supplier-access'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { DispatchContextRow, TaskRow } from '../runtime/orchestration/db/orchestration-records'
import { resolveInvoiceDelegationJournalTarget } from './pegolotti-invoice-delegation-target'
import type { PegolottiNativeDelegationAssignment } from './pegolotti-native-delegation'

type Assignment = PegolottiNativeDelegationAssignment & {
  supplierId: PegolottiLiveSupplierId
  accountKey: string | null
}

type ParticipantSession = Pick<AgentSessionConversationView, 'sessionId' | 'location' | 'provider'>

function localFolderSession(session: ParticipantSession | null | undefined, sessionId: string) {
  return (
    session?.sessionId === sessionId &&
    session.location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
    session.location.workspaceKind === 'folder' &&
    session.location.wslDistro === null
  )
}

// The caller reads one candidate for the active profile; missing evidence leaves the old session untouched.
export function projectInvoiceDelegationActivity({
  profileId,
  assignment,
  supplier,
  bots,
  sender,
  recipient,
  task,
  currentDispatch,
  operationId,
  journal
}: {
  profileId: string
  assignment: Assignment | null
  supplier: { id: PegolottiLiveSupplierId; accountKey: string | null } | null
  bots: readonly Bot[]
  sender: ParticipantSession | null | undefined
  recipient: ParticipantSession | null | undefined
  task: Pick<TaskRow, 'id' | 'run_id' | 'spec' | 'status'> | undefined
  /** The native task's latest attempt, including a failed or completed one. */
  currentDispatch:
    | Pick<
        DispatchContextRow,
        | 'id'
        | 'run_id'
        | 'task_id'
        | 'creator_orca_session_id'
        | 'assignee_orca_session_id'
        | 'creator_pane_key'
        | 'assignee_pane_key'
        | 'host_scope'
        | 'status'
      >
    | undefined
  operationId: string | undefined
  journal?: Pick<AgentJournalSnapshot, 'sessionId' | 'items' | 'submissions'>
}) {
  if (
    !assignment ||
    assignment.profileId !== profileId ||
    supplier?.id !== assignment.supplierId ||
    supplier.accountKey !== assignment.accountKey ||
    !localFolderSession(sender, assignment.senderSessionId) ||
    !localFolderSession(recipient, assignment.recipientSessionId) ||
    recipient?.location.workspaceId !== assignment.recipientWorktreeId
  ) {
    return null
  }

  const localBots = bots.filter(({ hostId }) => hostId === LOCAL_EXECUTION_HOST_ID)
  const principal = botOfHomeWorkspace(localBots, sender?.location.workspaceId)
  const specialist = botOfHomeWorkspace(localBots, recipient.location.workspaceId)
  if (
    principal?.id !== assignment.senderBotId ||
    principal.pegolottiManagedRole !== 'main-assistant' ||
    specialist?.id !== assignment.recipientBotId ||
    !isPegolottiInvoicesAssistant(specialist) ||
    specialist.firstRun ||
    sender?.provider !== principal.agent ||
    recipient.provider !== specialist.agent ||
    !hasPegolottiSupplierReadAccess(principal, assignment.supplierId) ||
    !hasPegolottiSupplierReadAccess(specialist, assignment.supplierId)
  ) {
    return null
  }

  const { runId, taskId, dispatchId, coordinatorSessionId, recipientRootSessionId } = assignment
  if (
    task?.id !== taskId ||
    task.run_id !== runId ||
    !task.spec.startsWith(`${assignment.marker}\n`) ||
    currentDispatch?.id !== dispatchId ||
    currentDispatch.run_id !== runId ||
    currentDispatch.task_id !== taskId ||
    currentDispatch.creator_orca_session_id !== coordinatorSessionId ||
    currentDispatch.assignee_orca_session_id !== recipientRootSessionId ||
    currentDispatch.creator_pane_key !== null ||
    currentDispatch.assignee_pane_key !== null ||
    currentDispatch.host_scope !== null ||
    coordinatorSessionId === recipientRootSessionId ||
    operationId !== assignment.operationId
  ) {
    return null
  }

  const request = { profileId, runId, taskId, dispatchId }
  return {
    ...request,
    supplierId: assignment.supplierId,
    recipientBotId: specialist.id,
    senderSessionId: assignment.senderSessionId,
    coordinatorSessionId,
    taskStatus: task.status,
    dispatchStatus: currentDispatch.status,
    link: journal
      ? resolveInvoiceDelegationJournalTarget({
          request,
          binding: assignment,
          task,
          dispatch: currentDispatch,
          journal
        })
      : null
  }
}
