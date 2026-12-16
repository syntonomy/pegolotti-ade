import { useMemo, useState } from 'react'
import { Plus, Search } from 'lucide-react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { PegolottiConversation } from '../../../../../shared/pegolotti-conversations'
import { PegolottiConversationRow } from './PegolottiConversationRow'

function FilterChip({
  pressed,
  onPress,
  children
}: {
  pressed: boolean
  onPress: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onPress}
      className={cn(
        'min-h-[34px] shrink-0 rounded-full border px-3 text-[13px] font-semibold outline-none',
        'focus-visible:ring-2 focus-visible:ring-ring',
        pressed
          ? 'border-[var(--pegolotti-ink)] bg-[var(--pegolotti-ink)] text-[var(--pegolotti-surface)]'
          : 'border-border hover:bg-[var(--pegolotti-sunken)]'
      )}
    >
      {children}
    </button>
  )
}

export function PegolottiConversationListView({
  title,
  createLabel,
  conversations,
  activeBotId,
  onOpen,
  onCreate
}: {
  title: string
  createLabel: string
  conversations: readonly PegolottiConversation[]
  activeBotId: string | undefined
  onOpen: (conversation: PegolottiConversation) => void
  onCreate: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [query, setQuery] = useState('')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const waiting = (conversation: PegolottiConversation): boolean =>
    conversation.unread || conversation.live === 'needs-you'
  const unreadCount = conversations.filter(waiting).length
  const visible = useMemo(() => {
    const wanted = query.trim().toLocaleLowerCase(locale)
    return conversations.filter(
      (conversation) =>
        (!unreadOnly || conversation.unread || conversation.live === 'needs-you') &&
        (!wanted ||
          `${conversation.title} ${conversation.preview ?? ''}`
            .toLocaleLowerCase(locale)
            .includes(wanted))
    )
  }, [conversations, query, unreadOnly, locale])
  const searchLabel = t('pegolotti.conversations.search', 'Search')
  return (
    <nav
      aria-label={title}
      className="flex w-[clamp(300px,27.2vw,392px)] shrink-0 flex-col border-r border-border bg-card"
    >
      <div className="flex min-h-[62px] shrink-0 items-center gap-2.5 px-3.5 pt-3 pb-2.5">
        <h1 className="min-w-0 flex-1 truncate text-2xl leading-[30px] font-extrabold tracking-tight">
          {title}
        </h1>
        <button
          type="button"
          aria-label={createLabel}
          title={createLabel}
          onClick={onCreate}
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[var(--pegolotti-yellow)] text-[var(--pegolotti-ink)] outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Plus aria-hidden="true" className="size-5" />
        </button>
      </div>
      <label className="mx-3.5 flex h-[42px] shrink-0 items-center gap-2 rounded-xl bg-[var(--pegolotti-sunken)] px-3 text-muted-foreground focus-within:ring-1 focus-within:ring-muted-foreground">
        <Search aria-hidden="true" className="size-[18px] shrink-0" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={searchLabel}
          aria-label={searchLabel}
          className="min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-foreground"
        />
      </label>
      <div className="flex shrink-0 gap-1.5 px-3.5 py-2.5">
        <FilterChip pressed={!unreadOnly} onPress={() => setUnreadOnly(false)}>
          {t('pegolotti.conversations.all', 'All')}
        </FilterChip>
        <FilterChip pressed={unreadOnly} onPress={() => setUnreadOnly(true)}>
          {unreadCount > 0
            ? t('pegolotti.conversations.unreadCount', 'Unread · {{count}}', {
                count: unreadCount
              })
            : t('pegolotti.conversations.unreadFilter', 'Unread')}
        </FilterChip>
      </div>
      <ul className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-3.5">
        {visible.map((conversation) => (
          <PegolottiConversationRow
            key={`${conversation.botId}:${conversation.productId ?? ''}`}
            conversation={conversation}
            active={!conversation.productId && conversation.botId === activeBotId}
            locale={locale}
            onOpen={() => onOpen(conversation)}
          />
        ))}
        {visible.length === 0 && (
          <li className="px-4 py-8 text-center text-sm text-muted-foreground">
            {t('pegolotti.conversations.empty', 'No conversation here.')}
          </li>
        )}
      </ul>
    </nav>
  )
}
