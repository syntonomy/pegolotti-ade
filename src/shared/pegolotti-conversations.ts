import type { Bot } from './bot-types'
import type { BotChatTreeChat } from './bots/bot-chat-tree'
import { pegolottiSupplierAgentSupplierId } from './bots/pegolotti-supplier-access'
import type { PegolottiLiveSupplierId } from './pegolotti'

/** `pegolotti`: the main agent. `module`: an activated module's agent. `assistant`: one the owner made. */
export type PegolottiConversationKind = 'pegolotti' | 'supplier' | 'watch' | 'module' | 'assistant'

export type PegolottiConversation = {
  botId: string
  chatId: string | undefined
  kind: PegolottiConversationKind
  title: string
  supplierId?: PegolottiLiveSupplierId
  /** A watched article of the store: its row opens the search agent on that article's offers. */
  productId?: string
  pinned: boolean
  live: BotChatTreeChat['live']
  lastActiveAt: number
  unread: boolean
  preview?: string
}

const KIND_BY_ROLE: Partial<
  Record<NonNullable<Bot['pegolottiManagedRole']>, PegolottiConversationKind>
> = {
  'main-assistant': 'pegolotti',
  'custom-assistant': 'assistant',
  'supplier-agent': 'supplier',
  discovery: 'watch',
  'price-watch': 'watch',
  stocks: 'module',
  treasury: 'module',
  recipes: 'module'
}

export function pegolottiConversationKind(
  bot: Pick<Bot, 'pegolottiManagedRole'>
): PegolottiConversationKind | undefined {
  return bot.pegolottiManagedRole ? KIND_BY_ROLE[bot.pegolottiManagedRole] : undefined
}

function rank(conversation: PegolottiConversation): number {
  if (conversation.pinned) {
    return 0
  }
  return conversation.live === 'needs-you' ? 1 : 2
}

/**
 * One row per agent the restaurant talks to. The specialists Pegolotti delegates to (invoices,
 * orders, products…) stay behind its conversation and get no row.
 */
export function listPegolottiConversations(
  bots: readonly Bot[],
  homeChats: ReadonlyMap<string, BotChatTreeChat>
): PegolottiConversation[] {
  const conversations: PegolottiConversation[] = []
  for (const bot of bots) {
    const kind = pegolottiConversationKind(bot)
    const supplierId = pegolottiSupplierAgentSupplierId(bot)
    if (!kind || bot.firstRun || (kind === 'supplier' && !supplierId)) {
      continue
    }
    const chat = homeChats.get(bot.id)
    conversations.push({
      botId: bot.id,
      chatId: chat?.chatId ?? bot.chatSessionId ?? undefined,
      kind,
      title: bot.name,
      supplierId,
      pinned: kind === 'pegolotti',
      live: chat?.live ?? 'idle',
      lastActiveAt: chat?.lastActiveAt ?? bot.updatedAt,
      unread: chat?.unread ?? false,
      preview: chat?.preview
    })
  }
  return conversations.sort(
    (a, b) => rank(a) - rank(b) || b.lastActiveAt - a.lastActiveAt || a.botId.localeCompare(b.botId)
  )
}
