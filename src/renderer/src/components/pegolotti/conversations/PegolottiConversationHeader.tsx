import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { pegolottiSupplierAgentSupplierId } from '../../../../../shared/bots/pegolotti-supplier-access'
import { pegolottiConversationKind } from '../../../../../shared/pegolotti-conversations'
import { PegolottiConversationAvatar } from './PegolottiConversationRow'

/** Who the open conversation is with, above its messages. */
export function PegolottiConversationHeader({
  botId
}: {
  botId: string | undefined
}): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  const bot = useBots().find(({ id }) => id === botId)
  const kind = bot && pegolottiConversationKind(bot)
  if (!bot || !kind) {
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
    <header className="flex shrink-0 items-center gap-2.5 border-b border-border bg-card px-[18px] py-3">
      <PegolottiConversationAvatar
        conversation={{
          kind,
          title: bot.name,
          botId: bot.id,
          supplierId: pegolottiSupplierAgentSupplierId(bot)
        }}
        locale={locale}
        className="size-10 text-sm"
      />
      <span className="flex min-w-0 flex-col">
        <strong className="truncate text-base leading-[22px] font-bold">{bot.name}</strong>
        <span className="truncate text-[12.5px] leading-[18px] text-muted-foreground">
          {subtitle}
        </span>
      </span>
    </header>
  )
}
