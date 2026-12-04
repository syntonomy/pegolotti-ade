import {
  isPegolottiAssistantPermissionMode,
  pegolottiAssistantPermissionMode
} from '../../shared/bots/pegolotti-assistant-permissions'
import { OWNER_ACTS_FOR } from '../../shared/bots/bot-acts-for'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { chatThatTookIt } from '../bots/bot-automation-sessions'
import { requireStructuredHost, runtimeBotChats, startBotSession } from '../bots/bot-chat-session'
import { watchBotTurnEnds } from '../bots/bot-run-turn-watch'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { WhatsAppAssistantAnswer } from '../pegolotti/whatsapp-assistant-channel'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState } from './main-process-state'

export async function replyInPegolottiWhatsAppConversation(
  runtime: OrcaRuntimeService,
  input: Parameters<WhatsAppAssistantAnswer>[0]
): Promise<string | null> {
  const { signal } = input
  const message = input.text.trim()
  const profile = mainProcessState.activeOrcaProfile
  const profileId = profile?.profile.id
  if (!message || !profileId || signal.aborted || mainProcessState.runtime !== runtime) {
    return null
  }

  const principal = () => {
    if (!runtime.bots.enabled()) {
      return undefined
    }
    const assistants = runtime.bots
      .list()
      .filter((bot) => bot.pegolottiManagedRole === 'main-assistant')
    const bot = assistants.length === 1 ? assistants[0] : undefined
    return bot?.agent === 'codex' && bot.hostId === LOCAL_EXECUTION_HOST_ID && !bot.paused
      ? bot
      : undefined
  }
  const bot = principal()
  if (!bot || (input.sessionId !== null && input.sessionId === bot.chatSessionId)) {
    return null
  }

  const host = await requireStructuredHost(runtime)
  const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
  const currentAssistant = () => {
    if (
      signal.aborted ||
      mainProcessState.runtime !== runtime ||
      mainProcessState.activeOrcaProfile !== profile ||
      getStructuredAgentSessionHost() !== host
    ) {
      return undefined
    }
    const current = principal()
    return current?.id === bot.id && current.folderWorkspaceId === bot.folderWorkspaceId
      ? current
      : undefined
  }
  if (!currentAssistant()) {
    return null
  }

  const sessionId =
    input.sessionId ??
    (await startBotSession(
      runtime,
      { ...bot, permissionMode: pegolottiAssistantPermissionMode },
      { background: true, actsFor: { actsFor: [...OWNER_ACTS_FOR] } }
    ))
  const maySend = () => {
    const current = currentAssistant()
    const store = host.deps.store
    const record = store.getRecord(sessionId)
    return (
      current !== undefined &&
      current.chatSessionId !== sessionId &&
      record?.provider === 'codex' &&
      isPegolottiAssistantPermissionMode(record.permissionMode) &&
      record.location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
      record.location.wslDistro === null &&
      record.location.workspaceKind === 'folder' &&
      record.location.workspaceId === workspaceId &&
      (store.isSessionInBackground(sessionId) || store.getSessionTabId(sessionId) !== null)
    )
  }
  if (!maySend()) {
    return null
  }
  if (input.sessionId === null) {
    await host.setUserConversationName(sessionId, input.conversationName ?? 'WhatsApp', 'rename')
    if (!maySend()) {
      return null
    }
    await input.rememberSession(sessionId)
    if (!maySend()) {
      return null
    }
  }

  const watch = watchBotTurnEnds(host)
  try {
    const sent = chatThatTookIt(
      await runtimeBotChats(runtime).sendToSession(
        bot.id,
        sessionId,
        message,
        undefined,
        undefined,
        () => {
          if (!maySend()) {
            throw new Error('pegolotti_whatsapp_session_unavailable')
          }
        }
      )
    )
    if (sent.sessionId !== sessionId || !maySend()) {
      return null
    }
    const turn = await watch.next(sent, undefined, signal)
    return maySend() && 'outcome' in turn && turn.outcome === 'success'
      ? turn.message.trim() || null
      : null
  } catch (error) {
    if (!maySend()) {
      return null
    }
    throw error
  } finally {
    watch.dispose()
  }
}
