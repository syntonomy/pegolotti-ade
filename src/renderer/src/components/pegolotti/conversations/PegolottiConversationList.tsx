import { useCallback, useEffect, useMemo, useState } from 'react'
import { useBotOwnChatTree } from '@/components/bots/use-bot-chat-tree'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../../shared/bots/bot-chat-tree'
import {
  listPegolottiConversations,
  pegolottiConversationKind,
  type PegolottiConversation
} from '../../../../../shared/pegolotti-conversations'
import { publishPegolottiConversationActivity } from './pegolotti-conversation-activity'
import { PegolottiConversationListView } from './PegolottiConversationListView'
import { PegolottiDestinationRail, type PegolottiDestination } from './PegolottiDestinationRail'
import { usePegolottiConversationSeen } from './use-pegolotti-conversation-seen'
import { usePegolottiDiscoveryWatches } from './use-pegolotti-discovery-watches'

/** Reads one agent's home chat; a hook per agent, so each mounts its own reader. */
function HomeChatReader({
  bot,
  onChat
}: {
  bot: Bot
  onChat: (botId: string, chat: BotChatTreeChat | undefined) => void
}): null {
  const { chats } = useBotOwnChatTree(bot)
  const home = chats.find((chat) => chat.origin === 'home' && !chat.closed)
  useEffect(() => onChat(bot.id, home), [bot.id, home, onChat])
  return null
}

const SUPPLIER_PAGES: readonly unknown[] = [
  'suppliers',
  'catalogue',
  'orders',
  'supplier-discovery'
]

function waiting(conversation: PegolottiConversation): boolean {
  return conversation.unread || conversation.live === 'needs-you'
}

/** The conversations interface's left side: the destination rail, then the list it opens. */
export function PegolottiConversationList({
  activeBotId,
  page,
  settingsOpen,
  showStore,
  onOpen,
  onOpenWatch,
  onCreateAgent,
  onNavigate
}: {
  activeBotId: string | undefined
  page: string | null
  settingsOpen: boolean
  showStore: boolean
  onOpen: (bot: Bot) => void
  onOpenWatch: (productId: string) => void
  onCreateAgent: () => void
  onNavigate: (route: 'store' | 'suppliers' | 'settings') => void
}): React.JSX.Element {
  const bots = useBots()
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const [homeChats, setHomeChats] = useState<ReadonlyMap<string, BotChatTreeChat>>(new Map())
  const listed = useMemo(() => bots.filter((bot) => pegolottiConversationKind(bot)), [bots])

  useEffect(() => {
    if (!profileId) {
      return
    }
    const sync = (): void => {
      void window.api.pegolotti?.syncSupplierAgents().catch(() => {})
    }
    sync()
    // A supplier connected in a portal window gets its agent when the app comes back to front.
    window.addEventListener('focus', sync)
    return () => window.removeEventListener('focus', sync)
  }, [profileId])

  const onChat = useCallback((botId: string, chat: BotChatTreeChat | undefined): void => {
    setHomeChats((current) => {
      if (current.get(botId) === chat) {
        return current
      }
      const next = new Map(current)
      if (chat) {
        next.set(botId, chat)
      } else {
        next.delete(botId)
      }
      return next
    })
  }, [])

  const listedConversations = useMemo(
    () => listPegolottiConversations(listed, homeChats),
    [listed, homeChats]
  )
  const seenConversations = usePegolottiConversationSeen(
    profileId,
    listedConversations,
    activeBotId
  )
  const watched = usePegolottiDiscoveryWatches(profileId)
  const t = useTranslate()
  const conversations = useMemo(() => {
    const discoveryBotId = listed.find((bot) => bot.pegolottiManagedRole === 'discovery')?.id
    return [
      ...seenConversations,
      ...watched.map((product): PegolottiConversation => ({
        botId: discoveryBotId ?? 'pegolotti-discovery',
        chatId: undefined,
        kind: 'watch',
        title: product.name,
        productId: product.productId,
        pinned: false,
        live: 'idle',
        lastActiveAt: 0,
        unread: product.unreadCount > 0,
        preview: t('pegolotti.conversations.offers', '{{count}} offers, {{unread}} unread', {
          count: product.offerCount,
          unread: product.unreadCount
        })
      }))
    ]
  }, [seenConversations, watched, listed, t])
  useEffect(() => publishPegolottiConversationActivity(conversations), [conversations])
  const suppliers = conversations.filter(({ kind }) => kind === 'supplier')
  const others = conversations.filter(({ kind }) => kind !== 'supplier')
  const active = conversations.find(
    (conversation) => !conversation.productId && conversation.botId === activeBotId
  )
  const section = !active ? undefined : active.kind === 'supplier' ? 'suppliers' : 'pegolotti'
  const current: PegolottiDestination | undefined = settingsOpen
    ? 'settings'
    : (section ??
      (page === 'store' ? 'store' : SUPPLIER_PAGES.includes(page) ? 'suppliers' : undefined))
  const rows = section === 'suppliers' ? suppliers : others
  const open = (conversation: PegolottiConversation | undefined): boolean => {
    const bot = listed.find(({ id }) => id === conversation?.botId)
    if (conversation?.productId) {
      onOpenWatch(conversation.productId)
    } else if (bot) {
      onOpen(bot)
    }
    return Boolean(bot)
  }
  return (
    <>
      {listed.map((bot) => (
        <HomeChatReader key={bot.id} bot={bot} onChat={onChat} />
      ))}
      <PegolottiDestinationRail
        current={current}
        showStore={showStore}
        unread={{
          pegolotti: others.filter(waiting).length,
          suppliers: suppliers.filter(waiting).length
        }}
        onOpen={(destination) => {
          if (destination === 'pegolotti') {
            open(others.find(({ kind }) => kind === 'pegolotti'))
          } else if (destination !== 'suppliers' || !open(suppliers[0])) {
            onNavigate(destination)
          }
        }}
      />
      {/* Pegolotti's own conversation lists the others in its follow-up. */}
      {section &&
        (section === 'suppliers' || (rows.length > 1 && active?.kind !== 'pegolotti')) && (
          <PegolottiConversationListView
            key={section}
            title={
              section === 'suppliers'
                ? t('pegolotti.conversations.suppliers', 'Suppliers')
                : t('pegolotti.conversations.title', 'Conversations')
            }
            createLabel={
              section === 'suppliers'
                ? t('pegolotti.conversations.addSupplier', 'Add a supplier')
                : t('pegolotti.conversations.create', 'New conversation')
            }
            conversations={rows}
            activeBotId={activeBotId}
            onOpen={open}
            onCreate={section === 'suppliers' ? () => onNavigate('suppliers') : onCreateAgent}
          />
        )}
    </>
  )
}
