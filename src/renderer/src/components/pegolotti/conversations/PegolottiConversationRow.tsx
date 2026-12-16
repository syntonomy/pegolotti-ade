import { Bell, Bot, Package } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { PegolottiConversation } from '../../../../../shared/pegolotti-conversations'
import { PegolottiBrandMark } from '../shell/PegolottiBrandMark'

const SUPPLIER_TINTS = [
  'bg-[var(--pegolotti-supplier-1)]',
  'bg-[var(--pegolotti-supplier-2)]',
  'bg-[var(--pegolotti-supplier-3)]',
  'bg-[var(--pegolotti-supplier-4)]'
]

function supplierTint(key: string): string {
  let sum = 0
  for (const letter of key) {
    sum += letter.codePointAt(0) ?? 0
  }
  return SUPPLIER_TINTS[sum % SUPPLIER_TINTS.length]
}

function initials(title: string, locale: string): string {
  const words = title.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0]?.[0] ?? '')
  return letters.toLocaleUpperCase(locale)
}

export function PegolottiConversationAvatar({
  conversation,
  locale,
  className
}: {
  conversation: Pick<PegolottiConversation, 'kind' | 'title' | 'supplierId' | 'botId'>
  locale: string
  className?: string
}): React.JSX.Element {
  const { kind } = conversation
  if (kind === 'pegolotti') {
    return <PegolottiBrandMark className={cn('size-12 rounded-full', className)} />
  }
  const Icon = kind === 'watch' ? Bell : kind === 'module' ? Package : Bot
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-12 shrink-0 items-center justify-center rounded-full text-base font-bold',
        kind === 'supplier'
          ? cn('text-white', supplierTint(conversation.supplierId ?? conversation.botId))
          : kind === 'watch'
            ? 'border border-border bg-[var(--pegolotti-yellow-soft)]'
            : 'border border-border bg-[var(--pegolotti-sunken)]',
        className
      )}
    >
      {kind === 'supplier' ? initials(conversation.title, locale) : <Icon className="size-5" />}
    </span>
  )
}

function lastActiveLabel(at: number, locale: string): string {
  const date = new Date(at)
  const today = new Date().toDateString() === date.toDateString()
  return new Intl.DateTimeFormat(
    locale,
    today ? { hour: 'numeric', minute: '2-digit' } : { day: 'numeric', month: 'short' }
  ).format(date)
}

export function PegolottiConversationRow({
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
  const needsOwner = conversation.live === 'needs-you'
  const status =
    conversation.live === 'replying'
      ? t('pegolotti.conversations.replying', 'Writing…')
      : needsOwner
        ? t('pegolotti.conversations.needsYou', 'Waiting for your answer')
        : // A reply's preview is its raw Markdown; the row shows words only.
          conversation.preview?.replace(/[*_`#>]+/g, '').trim()
  const highlighted = conversation.unread || needsOwner
  return (
    <li>
      <button
        type="button"
        aria-current={active ? 'page' : undefined}
        onClick={onOpen}
        className={cn(
          'flex min-h-[70px] w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left outline-none',
          'focus-visible:ring-2 focus-visible:ring-ring',
          active ? 'bg-[var(--pegolotti-yellow-soft)]' : 'hover:bg-[var(--pegolotti-sunken)]'
        )}
      >
        <PegolottiConversationAvatar conversation={conversation} locale={locale} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2">
            <strong className="min-w-0 flex-1 truncate text-base leading-[22px] font-bold">
              {conversation.title}
            </strong>
            {conversation.lastActiveAt > 0 && (
              <time className="shrink-0 text-xs text-muted-foreground">
                {lastActiveLabel(conversation.lastActiveAt, locale)}
              </time>
            )}
          </span>
          <span className="flex h-[22px] items-center gap-2">
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-sm leading-5',
                highlighted ? 'font-semibold text-foreground' : 'text-muted-foreground'
              )}
            >
              {status ?? ' '}
            </span>
            {highlighted && (
              <span
                className={cn(
                  'flex shrink-0 items-center justify-center rounded-full bg-[var(--pegolotti-yellow)] text-xs font-bold text-[var(--pegolotti-ink)]',
                  needsOwner ? 'size-[22px]' : 'size-3'
                )}
              >
                {needsOwner && <span aria-hidden="true">!</span>}
                <span className="sr-only">{t('pegolotti.conversations.unread', 'Unread')}</span>
              </span>
            )}
          </span>
        </span>
      </button>
    </li>
  )
}
