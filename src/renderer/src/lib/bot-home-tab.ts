import type { Bot } from '../../../shared/bot-types'
import type { BotSessionStartParams } from '../../../shared/rpc-contract/bots-params'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { structuredAgentSessionTabId } from '../../../shared/agent-session/view/structured-agent-session-projection'
import {
  appendNativeChatDraftCache,
  readNativeChatDraftCache
} from '@/components/native-chat/drafts/native-chat-draft-views'
import { hydrateNativeChatComposerDrafts } from '@/components/native-chat/drafts/native-chat-composer-draft-load'
import { requestNativeChatComposerFocus } from '@/components/native-chat/composer/focus/native-chat-composer-focus-intent'
import { structuredAgentSessionDraftScopeKey } from '@/components/native-chat/drafts/native-chat-draft-scope'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { useAppStore } from '@/store'
import { selectFocusedChatTab } from './focused-chat-workers'
import { activateAndRevealFolderWorkspace } from './workspace/activation/worktree-activation'
import {
  activateStructuredAgentSessionById,
  activateStructuredAgentSessionTabOnOwner
} from './agent-session/structured-agent-session-tab-activation'
import { readHostBots } from './bot-catalog-snapshot'
import { refreshBotHost } from './bot-host-refresh'
import { botTarget, callBotRpc, type BotRef } from './bot-hosts'

/** Keeps the bot's Chat, its Home tab, or creates one if it has none that still fits. */
export async function openBotChat(bot: BotRef): Promise<string> {
  const { sessionId } = await callBotRpc<{ sessionId: string }>(bot, 'bots.chat.open', {
    botId: bot.id
  })
  await refreshBotHost(bot.hostId)
  return sessionId
}

/** A new conversation with the bot beside its Home Chat. */
export async function startBotSession(
  bot: BotRef,
  params: Omit<BotSessionStartParams, 'botId'>
): Promise<string> {
  const { sessionId } = await callBotRpc<{ sessionId: string }>(bot, 'bots.session.start', {
    ...params,
    botId: bot.id
  })
  return sessionId
}

/** False when the home is not in the catalog (or not reachable) yet. */
export function openBotHome(bot: Bot): boolean {
  return (
    activateAndRevealFolderWorkspace(bot.folderWorkspaceId, {
      executionHostId: bot.hostId,
      // Bots are not rows of the workspace list.
      revealInSidebar: false
    }) !== false
  )
}

/**
 * The bot's page on its Home tab, whatever tab was last open there. False when its home can't open yet.
 * `draft` is added to Home's unsent message, never sent, and its composer takes focus.
 */
export async function openBotHomeTab(
  bot: Bot,
  options?: {
    draft?: string
    requireChat?: boolean
    deduplicateDraft?: boolean
    resumeConversation?: boolean
    separateDraft?: boolean
  },
  beforeDraft?: (sessionId: string) => Promise<void>
): Promise<boolean> {
  const worktreeId = folderWorkspaceKey(bot.folderWorkspaceId)
  const focusedChat =
    options?.resumeConversation || options?.separateDraft
      ? selectFocusedChatTab(useAppStore.getState(), worktreeId)
      : null
  if (options?.resumeConversation && focusedChat && openBotHome(bot)) {
    return true
  }
  // Home exists before the page opens, so the page lands on it rather than on a new terminal.
  let chatSessionId = options?.requireChat
    ? await openBotChat(bot)
    : await openBotChat(bot).catch((error: unknown) => {
        console.error('Failed to open the bot chat:', error)
        return null
      })
  if (chatSessionId && options?.draft && options.separateDraft) {
    await hydrateNativeChatComposerDrafts()
    const draftFor = (sessionId: string): string =>
      readNativeChatDraftCache(structuredAgentSessionDraftScopeKey(sessionId)).trim()
    if (focusedChat && draftFor(focusedChat.entityId) === options.draft) {
      chatSessionId = focusedChat.entityId
    } else {
      const homeDraft = draftFor(chatSessionId)
      if (homeDraft && homeDraft !== options.draft) {
        chatSessionId = await startBotSession(bot, { agent: bot.agent })
      }
    }
  }
  // The home must be in the catalog before it can open.
  await useAppStore
    .getState()
    .fetchFolderWorkspaces({ runtimeEnvironmentId: runtimeTargetEnvironmentId(botTarget(bot)) })
  if (chatSessionId && options?.draft) {
    await beforeDraft?.(chatSessionId)
  }
  if ((options?.requireChat && !chatSessionId) || !openBotHome(bot)) {
    return false
  }
  if (chatSessionId) {
    // An open Home switches here; one not in this window yet opens when the host's activation arrives.
    if (!activateStructuredAgentSessionById({ worktreeId, sessionId: chatSessionId })) {
      activateStructuredAgentSessionTabOnOwner(worktreeId, chatSessionId)
    }
    if (options?.draft) {
      const scope = structuredAgentSessionDraftScopeKey(chatSessionId)
      if (!options.deduplicateDraft || !readNativeChatDraftCache(scope).includes(options.draft)) {
        appendNativeChatDraftCache(scope, options.draft)
      }
      // The draft lands once, here: the cache reaches a mounted composer and seeds one that mounts
      // later. The focus request after the activation only puts the caret after it, adding nothing.
      requestNativeChatComposerFocus(structuredAgentSessionTabId(chatSessionId), {
        revealDraft: true
      })
    }
  }
  return true
}

/** Reads the host's list first when nothing has loaded it yet. False for no such bot. */
export async function openBotHomeTabById(ref: BotRef): Promise<boolean> {
  const find = (): Bot | undefined => readHostBots(ref.hostId).find((bot) => bot.id === ref.id)
  if (!find()) {
    await refreshBotHost(ref.hostId)
  }
  const bot = find()
  return bot ? openBotHomeTab(bot) : false
}
