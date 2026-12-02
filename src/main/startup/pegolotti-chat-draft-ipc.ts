import { ipcMain } from 'electron'
import { agentSessionLeaseAdmitsWriter } from '../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { pegolottiChatDraftRegistrationSchema } from '../../shared/pegolotti-chat-draft'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { pegolottiChatDraftContexts } from '../bots/pegolotti-chat-draft-context'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiMainWindow } from './pegolotti-main-window'

export function registerPegolottiChatDraftIpc(): void {
  ipcMain.handle('pegolotti:registerChatDraft', (event, raw: unknown) => {
    requirePegolottiMainWindow(event)
    const { profileId, botId, sessionId, draft } = pegolottiChatDraftRegistrationSchema.parse(raw)
    const runtime = state.runtime
    const ownerRecord = () => {
      if (
        !runtime?.bots.enabled() ||
        state.runtime !== runtime ||
        state.activeOrcaProfile?.profile.id !== profileId
      ) {
        return null
      }
      const bot = runtime.bots.list().find((candidate) => candidate.id === botId)
      const record = getStructuredAgentSessionHost()?.deps.store.getRecord(sessionId)
      return bot?.hostId === LOCAL_EXECUTION_HOST_ID &&
        !bot.paused &&
        record?.provider === bot.agent &&
        record.location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
        record.location.wslDistro === null &&
        record.location.workspaceId === folderWorkspaceKey(bot.folderWorkspaceId)
        ? record
        : null
    }
    if (!ownerRecord()) {
      throw new Error('La fiche ou la conversation a changé.')
    }
    pegolottiChatDraftContexts.register({
      ...draft,
      sessionId,
      isCurrent: () => {
        const record = ownerRecord()
        return Boolean(record && agentSessionLeaseAdmitsWriter(record.lease))
      }
    })
  })
}
