import { ipcMain } from 'electron'
import { agentJournalSubmissionKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalSnapshot } from '../../shared/agent-session/journal/agent-session-journal-types'
import {
  pegolottiInvoiceDelegationLinkRequest,
  pegolottiNativeDelegationStatusRequest,
  type PegolottiInvoiceDelegationActivityUpdate,
  type PegolottiInvoiceDelegationLink
} from '../../shared/pegolotti-invoice-delegation-link'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { PegolottiService } from '../pegolotti'
import { projectInvoiceDelegationActivity } from '../pegolotti/pegolotti-invoice-delegation-activity'
import { readPegolottiNativeDelegationStatus } from '../pegolotti/pegolotti-native-delegation-status'
import type { StoredInvoiceDelegation } from '../pegolotti/pegolotti-invoice-delegation-store'
import { chatTaskOperationId } from '../runtime/rpc/methods/orchestration/chat-task-delivery'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiActiveProfile, requirePegolottiMainWindow } from './pegolotti-main-window'

type ProfileService = (profileId: string) => PegolottiService | null

function readDelegationScope(profileId: string, serviceForProfile: ProfileService) {
  const profile = state.activeOrcaProfile
  const runtime = state.runtime
  const host = getStructuredAgentSessionHost()
  const service = serviceForProfile(profileId)
  if (profile?.profile.id !== profileId || !runtime || !host || !service) {
    return null
  }
  const isCurrent = () =>
    state.activeOrcaProfile === profile &&
    state.runtime === runtime &&
    serviceForProfile(profileId) === service &&
    getStructuredAgentSessionHost() === host
  const read = (
    binding: StoredInvoiceDelegation,
    latestAttempt: boolean,
    journal?: Pick<AgentJournalSnapshot, 'sessionId' | 'items' | 'submissions'>
  ) => {
    if (!isCurrent() || !service.liveSupplierIds().includes(binding.supplierId)) {
      return null
    }
    const db = runtime.getOrchestrationDb()
    const task = db.getTask(binding.taskId)
    const dispatch = latestAttempt
      ? db.getDispatchContext(binding.taskId)
      : db.getDispatchContextById(binding.dispatchId)
    const projection = projectInvoiceDelegationActivity({
      profileId,
      assignment: binding,
      supplier: { id: binding.supplierId, accountKey: binding.accountKey },
      bots: runtime.bots.list(),
      sender: host.deps.store.getRecord(binding.senderSessionId),
      recipient: host.deps.store.getRecord(binding.recipientSessionId),
      task,
      currentDispatch: dispatch,
      operationId: dispatch && chatTaskOperationId(dispatch),
      journal
    })
    const observedAt = Date.parse(
      dispatch?.completed_at ?? dispatch?.dispatched_at ?? dispatch?.created_at ?? ''
    )
    return projection && { ...projection, ...(Number.isFinite(observedAt) && { observedAt }) }
  }
  return { service, host, read }
}

export function publishPegolottiInvoiceDelegationRecorded(profileId: string): void {
  const window = state.mainWindow
  if (state.activeOrcaProfile?.profile.id !== profileId || !window || window.isDestroyed()) {
    return
  }
  try {
    window.webContents.send('pegolotti:invoiceDelegationRecorded', profileId)
  } catch {
    // The task survives its window closing.
  }
}

export function registerPegolottiInvoiceDelegationIpc(serviceForProfile: ProfileService): void {
  ipcMain.handle('pegolotti:nativeDelegationStatus', async (event, input: unknown) => {
    requirePegolottiMainWindow(event)
    const request = pegolottiNativeDelegationStatusRequest.parse(input)
    const profileId = requirePegolottiActiveProfile()
    const runtime = state.runtime
    if (profileId !== request.profileId || !runtime || !serviceForProfile(profileId)) {
      return null
    }
    if (request.kind === 'invoice-delegation') {
      const scope = readDelegationScope(profileId, serviceForProfile)
      const binding = await scope?.service.invoiceDelegations.read(request)
      if (
        !binding ||
        binding.senderSessionId !== request.senderSessionId ||
        binding.recipientSessionId !== request.recipientSessionId ||
        !scope?.read(binding, false)
      ) {
        return null
      }
    }
    return readPegolottiNativeDelegationStatus(runtime, request)
  })
  ipcMain.handle(
    'pegolotti:invoiceDelegationActivity',
    async (event): Promise<PegolottiInvoiceDelegationActivityUpdate> => {
      requirePegolottiMainWindow(event)
      const profileId = requirePegolottiActiveProfile()
      const scope = readDelegationScope(profileId, serviceForProfile)
      const binding = await scope?.service.invoiceDelegations.latest(profileId)
      const projection = binding && scope?.read(binding, true)
      if (!projection || !scope || !binding) {
        return { profileId, activity: null }
      }
      return {
        profileId,
        activity: {
          profileId,
          runId: projection.runId,
          taskId: projection.taskId,
          dispatchId: projection.dispatchId,
          supplierId: projection.supplierId,
          supplierName: scope.service.supplierName(projection.supplierId),
          recipientBotId: projection.recipientBotId,
          recipientSessionId: binding.recipientSessionId,
          senderSessionId: projection.senderSessionId,
          coordinatorSessionId: projection.coordinatorSessionId,
          ...(projection.observedAt !== undefined && { observedAt: projection.observedAt }),
          taskStatus: projection.taskStatus,
          dispatchStatus: projection.dispatchStatus
        }
      }
    }
  )
  ipcMain.handle(
    'pegolotti:invoiceDelegationLink',
    async (event, input: unknown): Promise<PegolottiInvoiceDelegationLink | null> => {
      requirePegolottiMainWindow(event)
      const request = pegolottiInvoiceDelegationLinkRequest.parse(input)
      const scope = readDelegationScope(request.profileId, serviceForProfile)
      const binding = await scope?.service.invoiceDelegations.read(request)
      if (
        !scope ||
        !binding ||
        binding.senderSessionId !== request.senderSessionId ||
        !scope.read(binding, false)
      ) {
        return null
      }
      const reads = await scope.host.journalReads(binding.recipientSessionId)
      const [direct, linked] = await Promise.all([
        reads.submission(binding.operationId),
        reads.input({ kind: 'linked-to', messageId: binding.operationId })
      ])
      const submissions = linked.submissions.filter(
        (submission) => submission.clientMessageId !== direct?.clientMessageId
      )
      if (direct) {
        submissions.push(direct)
      }
      const itemIds = new Set<string>()
      for (const submission of submissions) {
        itemIds.add(agentJournalSubmissionKey(submission.clientMessageId))
        if (submission.providerItemId) {
          itemIds.add(submission.providerItemId)
        }
      }
      const items = (await Promise.all([...itemIds].map((id) => reads.item(id)))).flatMap((item) =>
        item ? [item] : []
      )
      const currentBinding = await scope.service.invoiceDelegations.read(request)
      if (!currentBinding || currentBinding.operationId !== binding.operationId) {
        return null
      }
      return (
        scope.read(currentBinding, false, {
          sessionId: binding.recipientSessionId,
          submissions,
          items
        })?.link ?? null
      )
    }
  )
}
