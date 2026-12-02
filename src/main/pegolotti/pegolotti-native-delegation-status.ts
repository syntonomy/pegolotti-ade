import { isOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import type { Bot } from '../../shared/bot-types'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { isPegolottiStocksAssistant } from '../../shared/bots/pegolotti-stocks-role'
import {
  isPegolottiDocumentAssistant,
  isPegolottiPurchasingAssistant,
  isPegolottiSuppliersAssistant
} from '../../shared/bots/pegolotti-supplier-access'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type {
  PegolottiNativeDelegationStatus,
  PegolottiNativeDelegationStatusRequest
} from '../../shared/pegolotti-invoice-delegation-link'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { createCanonicalOrcaSessionResolver } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { conversationRecordReader } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'

const taskMarkers = {
  'basket-delegation': /^Pegolotti Achats · [a-f0-9]{64}\n/,
  'catalogue-delegation': /^Pegolotti Catalogue · [a-f0-9]{64}\n/,
  'invoice-delegation': /^Pegolotti Factures · [a-f0-9]{64}\n/,
  'order-delegation': /^Pegolotti Commandes · [a-f0-9]{64}\n/,
  'stock-delegation': /^Pegolotti Stocks · [a-f0-9]{64}\n/
}
const recipientRole = {
  'basket-delegation': isPegolottiPurchasingAssistant,
  'catalogue-delegation': isPegolottiSuppliersAssistant,
  'invoice-delegation': (bot: Bot) => isPegolottiDocumentAssistant(bot, 'invoices'),
  'order-delegation': (bot: Bot) => isPegolottiDocumentAssistant(bot, 'orders'),
  'stock-delegation': isPegolottiStocksAssistant
}

function delegationReport(result: string | null): string | null {
  const report = result?.trim()
  if (!report) {
    return null
  }
  if (!report.startsWith('{') && !report.startsWith('[')) {
    return report.slice(0, 1200)
  }
  try {
    const envelope: unknown = JSON.parse(report)
    if (
      !envelope ||
      typeof envelope !== 'object' ||
      !('provenance' in envelope) ||
      envelope.provenance !== 'worker_report'
    ) {
      return null
    }
    const body = 'body' in envelope && typeof envelope.body === 'string' && envelope.body.trim()
    const subject =
      'subject' in envelope && typeof envelope.subject === 'string' && envelope.subject.trim()
    return (body || subject || '').slice(0, 1200) || null
  } catch {
    return null
  }
}

export function readPegolottiNativeDelegationStatus(
  runtime: OrcaRuntimeService,
  request: PegolottiNativeDelegationStatusRequest
): PegolottiNativeDelegationStatus | null {
  if (!isOrcaSessionId(request.senderSessionId) || !isOrcaSessionId(request.recipientSessionId)) {
    return null
  }
  const records = getStructuredAgentSessionHost()?.deps.store
  const sender = records?.getRecord(request.senderSessionId)
  const recipient = records?.getRecord(request.recipientSessionId)
  if (
    !records ||
    !sender ||
    !recipient ||
    [sender, recipient].some(
      ({ location }) =>
        location.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
        location.workspaceKind !== 'folder' ||
        location.wslDistro !== null
    )
  ) {
    return null
  }

  const bots = runtime.bots.list().filter(({ hostId }) => hostId === LOCAL_EXECUTION_HOST_ID)
  const principal = botOfHomeWorkspace(bots, sender.location.workspaceId)
  const specialist = botOfHomeWorkspace(bots, recipient.location.workspaceId)
  if (
    principal?.pegolottiManagedRole !== 'main-assistant' ||
    sender.provider !== principal.agent ||
    !specialist ||
    specialist.firstRun ||
    recipient.provider !== specialist.agent ||
    !recipientRole[request.kind](specialist)
  ) {
    return null
  }

  const db = runtime.getOrchestrationDb()
  const task = db.getTask(request.taskId)
  const dispatch = db.getDispatchContextById(request.dispatchId)
  const root = createCanonicalOrcaSessionResolver(conversationRecordReader(records))
  if (
    task?.run_id !== request.runId ||
    !taskMarkers[request.kind].test(task.spec) ||
    dispatch?.run_id !== request.runId ||
    dispatch.task_id !== task.id ||
    dispatch.creator_orca_session_id !== root(request.senderSessionId) ||
    dispatch.assignee_orca_session_id !== root(request.recipientSessionId) ||
    dispatch.host_scope !== null ||
    dispatch.assignee_pane_key !== null ||
    dispatch.creator_pane_key !== null
  ) {
    return null
  }
  return {
    taskStatus: task.status,
    dispatchStatus: dispatch.status,
    worktreeId: recipient.location.workspaceId,
    result:
      db.getDispatchContext(task.id)?.id === dispatch.id ? delegationReport(task.result) : null
  }
}
