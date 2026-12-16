import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus, Settings } from 'lucide-react'
import { useBotOwnChatTree } from '@/components/bots/use-bot-chat-tree'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../../shared/bots/bot-chat-tree'
import {
  listPegolottiConversations,
  pegolottiConversationKind,
  type PegolottiConversation
} from '../../../../../shared/pegolotti-conversations'
import { PegolottiBrandMark } from '../shell/PegolottiBrandMark'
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

function lastActiveLabel(at: number, locale: string): string {
  const date = new Date(at)
  const today = new Date().toDateString() === date.toDateString()
  return new Intl.DateTimeFormat(
    locale,
    today ? { hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: '2-digit' }
  ).format(date)
}

function ConversationRow({
  conversation,
  active,
  locale,
  onOpen
}: {
  conversation: PegolottiConversation
  active: boolean
  locale: string
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const status =
    conversation.live === 'replying'
      ? t('pegolotti.conversations.replying', 'Writing…')
      : conversation.live === 'needs-you'
        ? t('pegolotti.conversations.needsYou', 'Waiting for your answer')
        : // A reply's preview is its raw Markdown; the row shows words only.
          conversation.preview?.replace(/[*_`#>]+/g, '').trim()
  return (
    <li>
      <button
        type="button"
        aria-current={active ? 'page' : undefined}
        onClick={onOpen}
        className={cn(
          'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left outline-none',
          'hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
          active && 'bg-accent'
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold',
            conversation.kind === 'pegolotti'
              ? 'bg-[var(--pegolotti-ink)] text-[var(--pegolotti-yellow)]'
              : 'bg-muted text-foreground'
          )}
        >
          {conversation.kind === 'pegolotti' ? (
            <PegolottiBrandMark />
          ) : (
            conversation.title.slice(0, 1).toLocaleUpperCase(locale)
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-sm font-medium">
              {conversation.title}
            </span>
            {conversation.lastActiveAt > 0 && (
              <span className="shrink-0 text-xs text-muted-foreground">
                {lastActiveLabel(conversation.lastActiveAt, locale)}
              </span>
            )}
          </span>
          <span className="flex items-center gap-2">
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-xs',
                conversation.live === 'needs-you' ? 'text-foreground' : 'text-muted-foreground'
              )}
            >
              {status ?? ' '}
            </span>
            {conversation.unread && (
              <span className="size-2 shrink-0 rounded-full bg-[var(--pegolotti-yellow)]">
                <span className="sr-only">{t('pegolotti.conversations.unread', 'Unread')}</span>
              </span>
            )}
          </span>
        </span>
      </button>
    </li>
  )
}

export function PegolottiConversationListView({
  conversations,
  activeBotId,
  onOpen,
  onCreateAgent,
  onOpenSettings
}: {
  conversations: readonly PegolottiConversation[]
  activeBotId: string | undefined
  onOpen: (conversation: PegolottiConversation) => void
  onCreateAgent: () => void
  onOpenSettings: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const createLabel = t('pegolotti.conversations.create', 'New conversation')
  const settingsLabel = t('pegolotti.desktop.935a52e205a9', 'Settings')
  return (
    <nav
      aria-label={t('pegolotti.conversations.title', 'Conversations')}
      className="flex w-80 shrink-0 flex-col border-r border-border bg-card"
    >
      <div className="flex shrink-0 items-center gap-1 px-4 pt-4 pb-2">
        <h1 className="min-w-0 flex-1 truncate text-lg font-semibold">
          {t('pegolotti.conversations.title', 'Conversations')}
        </h1>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={createLabel}
          title={createLabel}
          onClick={onCreateAgent}
        >
          <Plus aria-hidden="true" />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={settingsLabel}
          title={settingsLabel}
          onClick={onOpenSettings}
        >
          <Settings aria-hidden="true" />
        </Button>
      </div>
      <ul className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
        {conversations.map((conversation) => (
          <ConversationRow
            key={`${conversation.botId}:${conversation.productId ?? ''}`}
            conversation={conversation}
            active={!conversation.productId && conversation.botId === activeBotId}
            locale={locale}
            onOpen={() => onOpen(conversation)}
          />
        ))}
      </ul>
    </nav>
  )
}

export function PegolottiConversationList({
  activeBotId,
  onOpen,
  onOpenWatch,
  onCreateAgent,
  onOpenSettings
}: {
  activeBotId: string | undefined
  onOpen: (bot: Bot) => void
  onOpenWatch: (productId: string) => void
  onCreateAgent: () => void
  onOpenSettings: () => void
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
  return (
    <>
      {listed.map((bot) => (
        <HomeChatReader key={bot.id} bot={bot} onChat={onChat} />
      ))}
      <PegolottiConversationListView
        conversations={conversations}
        activeBotId={activeBotId}
        onOpen={(conversation) => {
          if (conversation.productId) {
            onOpenWatch(conversation.productId)
            return
          }
          const bot = listed.find(({ id }) => id === conversation.botId)
          if (bot) {
            onOpen(bot)
          }
        }}
        onCreateAgent={onCreateAgent}
        onOpenSettings={onOpenSettings}
      />
    </>
  )
}
