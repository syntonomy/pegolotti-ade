import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { PegolottiConversation } from '../../../../../shared/pegolotti-conversations'
import { PegolottiConversationRow } from './PegolottiConversationRow'

const DAY = 24 * 60 * 60 * 1000

/** What the agents did, grouped as the restaurant reads it: now, to check, today, yesterday, earlier. */
export function PegolottiFollowUpView({
  conversations,
  now,
  onOpen
}: {
  conversations: readonly PegolottiConversation[]
  now: number
  onOpen: (conversation: PegolottiConversation) => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const today = new Date(now).setHours(0, 0, 0, 0)
  const rest = conversations
    .filter(({ kind }) => kind !== 'pegolotti')
    .toSorted((a, b) => b.lastActiveAt - a.lastActiveAt)
  const live = rest.filter((row) => row.live === 'replying')
  const waiting = rest.filter(
    (row) => row.live !== 'replying' && (row.unread || row.live === 'needs-you')
  )
  const quiet = rest.filter(
    (row) => row.live !== 'replying' && !row.unread && row.live !== 'needs-you' && row.lastActiveAt
  )
  const groups = [
    { title: t('pegolotti.conversations.followUp.now', 'Right now'), rows: live },
    { title: t('pegolotti.conversations.followUp.check', 'To check'), rows: waiting },
    {
      title: t('pegolotti.conversations.followUp.today', 'Today'),
      rows: quiet.filter((row) => row.lastActiveAt >= today)
    },
    {
      title: t('pegolotti.conversations.followUp.yesterday', 'Yesterday'),
      rows: quiet.filter((row) => row.lastActiveAt < today && row.lastActiveAt >= today - DAY)
    },
    {
      title: t('pegolotti.conversations.followUp.earlier', 'Earlier'),
      rows: quiet.filter((row) => row.lastActiveAt < today - DAY)
    }
  ].filter(({ rows }) => rows.length)
  return (
    <div className="min-h-0 flex-1 overflow-y-auto scrollbar-sleek bg-card px-3 pb-8">
      <h2 className="px-2 pt-5 text-lg leading-6 font-bold">
        {t('pegolotti.conversations.followUp.title', 'Pegolotti follow-up')}
      </h2>
      {groups.length ? (
        groups.map(({ title, rows }) => (
          <section key={title}>
            <h3 className="mx-2 mt-[22px] mb-1.5 text-[13px] font-bold text-muted-foreground">
              {title}
            </h3>
            <ul>
              {rows.map((row) => (
                <PegolottiConversationRow
                  key={row.productId ? `watch:${row.productId}` : row.botId}
                  conversation={row}
                  active={false}
                  locale={locale}
                  onOpen={() => onOpen(row)}
                />
              ))}
            </ul>
          </section>
        ))
      ) : (
        <p className="px-2 pt-6 text-sm text-muted-foreground">
          {t('pegolotti.conversations.followUp.empty', 'No activity yet.')}
        </p>
      )}
    </div>
  )
}
