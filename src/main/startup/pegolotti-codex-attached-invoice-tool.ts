import { translateMain } from '../i18n/main-i18n'
import { z } from 'zod'
import { activeProviderContext } from '../../shared/agent-session/conversation-context/agent-session-provider-context'
import { agentJournalItemKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import { isRootAgentJournalItem } from '../../shared/agent-session/journal/agent-session-journal-producer'
import { agentSessionLeaseAdmitsWriter } from '../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import { readAgentJournalTurn } from '../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { PEGOLOTTI_PREPARE_ATTACHED_INVOICE_TOOL } from '../../shared/pegolotti-invoice-chat-import'
import { codexTurnLifecycleIdentity } from '../codex/structured/journal/codex-structured-journal-translation-turns'
import type { CodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import { mainProcessState as state } from './main-process-state'
import { captureInvoiceChatOwner } from './pegolotti-invoice-chat-attachment-ipc'
import { readInvoiceChatImportSource } from './pegolotti-invoice-chat-import-source'
import { invoiceChatAttachmentOwnerSchema } from '../../shared/pegolotti-invoice-chat-attachment'

const inputSchema = z.strictObject({})
const descriptor = {
  name: PEGOLOTTI_PREPARE_ATTACHED_INVOICE_TOOL,
  get description() {
    return translateMain(
      'pegolotti.startup.pegolotti.codex.attached.invoice.tool.46937e62b3',
      'Prepare supplier selection for the invoice PDF attached to the current message. The person confirms the import in Pegolotti.'
    )
  },
  inputSchema: z.toJSONSchema(inputSchema)
}
const missingAttachment = {
  success: false as const,
  text: 'Joignez le PDF avec « Joindre une facture PDF » puis envoyez la demande dans ce même message.'
}

export const pegolottiCodexAttachedInvoiceTool: CodexStructuredDynamicToolResolver = (origin) => {
  const target = invoiceChatAttachmentOwnerSchema.safeParse({
    profileId: state.activeOrcaProfile?.profile.id,
    workspaceId: origin.workspaceId,
    sessionId: origin.sessionId
  }).data
  const owner = target && captureInvoiceChatOwner(target)
  if (!target || !owner) {
    return undefined
  }
  return {
    descriptor,
    async invoke(call) {
      const isCurrent = () => {
        const record = owner.host.deps.store.getRecord(origin.sessionId)
        return (
          !call.signal.aborted &&
          call.sessionId === origin.sessionId &&
          call.workspaceId === origin.workspaceId &&
          call.fence === origin.fence &&
          owner.isCurrent() &&
          !!record &&
          record.lease.runtimeFence === origin.fence &&
          agentSessionLeaseAdmitsWriter(record.lease) &&
          activeProviderContext(record).head?.handle.nativeId === call.threadId
        )
      }
      if (!inputSchema.safeParse(call.arguments).success || !isCurrent()) {
        return missingAttachment
      }
      const journal = await owner.host.journalReads(target.sessionId)
      const turnId = agentJournalItemKey(codexTurnLifecycleIdentity(target.sessionId, call.turnId))
      const row = await journal.itemDetail(turnId)
      const turn = readAgentJournalTurn(row?.body)
      if (
        !row ||
        !isRootAgentJournalItem(row) ||
        turn?.turnId !== call.turnId ||
        turn.state !== 'running' ||
        !turn.userItemId
      ) {
        return missingAttachment
      }
      const submission = await journal.acceptedSendOfRow(turn.userItemId)
      if (!submission || !isCurrent()) {
        return missingAttachment
      }
      const result = await readInvoiceChatImportSource(journal, target, submission.clientMessageId)
      if (!result || !isCurrent()) {
        return missingAttachment
      }
      return { success: true, text: JSON.stringify(result) }
    }
  }
}
