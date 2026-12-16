import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { pegolottiSupplierAgentSupplierId } from '../../../../../shared/bots/pegolotti-supplier-access'
import { pegolottiConversationKind } from '../../../../../shared/pegolotti-conversations'
import { PegolottiConversationAvatar } from './PegolottiConversationRow'

/** A listed agent's picture, the same in its row, its header and its empty chat. */
export function PegolottiBotAvatar({
  bot,
  className
}: {
  bot: Bot
  className?: string
}): React.JSX.Element | null {
  const locale = useIntlLocale()
  const kind = pegolottiConversationKind(bot)
  return kind ? (
    <PegolottiConversationAvatar
      conversation={{
        kind,
        title: bot.name,
        botId: bot.id,
        supplierId: pegolottiSupplierAgentSupplierId(bot)
      }}
      locale={locale}
      className={className}
    />
  ) : null
}

/** Who the open conversation is with: the avatar, name and role its header leads with. */
export function PegolottiConversationIdentity({ bot }: { bot: Bot }): React.JSX.Element | null {
  const t = useTranslate()
  const kind = pegolottiConversationKind(bot)
  if (!kind) {
    return null
  }
  const subtitle =
    kind === 'supplier'
      ? t('pegolotti.conversations.supplierAgent', 'Dedicated agent')
      : kind === 'pegolotti'
        ? t('pegolotti.conversations.mainAgent', 'Your restaurant’s assistant')
        : kind === 'watch'
          ? t('pegolotti.conversations.watchAgent', 'Search and price watch')
          : t('pegolotti.conversations.assistantAgent', 'Assistant')
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <PegolottiBotAvatar bot={bot} className="size-10 text-sm" />
      <span className="flex min-w-0 flex-col">
        <strong className="truncate text-base leading-[22px] font-bold">{bot.name}</strong>
        <span className="truncate text-[12.5px] leading-[18px] font-normal tracking-normal text-muted-foreground">
          {subtitle}
        </span>
      </span>
    </span>
  )
}
