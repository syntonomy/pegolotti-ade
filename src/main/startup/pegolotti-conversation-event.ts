import { findPegolottiSupplierAgent } from '../../shared/bots/pegolotti-supplier-access'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  pegolottiConversationEventBody,
  pegolottiConversationEventClientMessageId,
  type PegolottiConversationEventNote
} from '../../shared/pegolotti-conversation-event-note'
import { AGENT_SESSION_TURN_PREVIEW_CHARS } from '../../shared/agent-session/lifecycle/records/agent-session-last-turn'
import { requireStructuredHost, runtimeBotChats } from '../bots/bot-chat-session'
import { writeStructuredAgentSessionOrcaNote } from '../native-chat/agent-session-wire/structured-agent-session-orca-note'
import { mainProcessState as state } from './main-process-state'

/** Posts a business event in the supplier's conversation; a no-op until the owner opted in. */
export async function postPegolottiSupplierEvent(
  profileId: string,
  supplierId: PegolottiLiveSupplierId,
  event: Omit<PegolottiConversationEventNote, 'at'>
): Promise<void> {
  const { runtime } = state
  if (
    state.store?.getSettings().pegolottiConversations !== true ||
    state.activeOrcaProfile?.profile.id !== profileId ||
    !runtime?.bots.enabled()
  ) {
    return
  }
  const bot = findPegolottiSupplierAgent(runtime.bots.list(), supplierId)
  if (!bot) {
    return
  }
  const host = await requireStructuredHost(runtime)
  const sessionId = await runtimeBotChats(runtime).ensure(bot.id)
  const at = Date.now()
  await writeStructuredAgentSessionOrcaNote(
    host,
    sessionId,
    pegolottiConversationEventClientMessageId(event.id),
    pegolottiConversationEventBody({ ...event, at })
  )
  // The chat list reads its preview and order from the last turn; a note opens none.
  const previous = host.deps.store.getRecord(sessionId)?.lastTurn
  await host.deps.store.updateRecord(sessionId, {
    kind: 'last-turn',
    lastTurn: {
      state: 'settled',
      at,
      ...(previous?.prompt ? { prompt: previous.prompt } : {}),
      reply: event.text.slice(0, AGENT_SESSION_TURN_PREVIEW_CHARS)
    }
  })
}
