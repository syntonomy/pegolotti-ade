import { useTranslate } from '@/i18n/use-translate'
import { usePegolottiConversationsMode } from '@/app-shell/use-pegolotti-conversations-mode'
import { pegolottiConversationKind } from '../../../../shared/pegolotti-conversations'
import { PegolottiBotAvatar } from '../pegolotti/conversations/PegolottiConversationIdentity'
import type { Bot } from '../../../../shared/bot-types'
import { useBotHome } from '../settings/bots/use-bot-home-file'
import type { NativeChatPersona } from '../native-chat/host-access/NativeChatEmptyState'
import { useBotForWorkspace } from './bot-workspace'
import { BotAvatar } from './BotAvatar'
import { useBotSoulDescription } from './bot-soul-description'

/** The first paragraph of the bot's SOUL.md; null until it has one of its own. */
export function useBotDescription(bot: Bot | null): string | null {
  return useBotSoulDescription(useBotHome(bot))
}

/** A chat in a bot's home greets as the bot: its picture, its name and its SOUL.md description. */
export function useBotChatPersona(workspaceId: string | null): NativeChatPersona | null {
  const t = useTranslate()
  const bot = useBotForWorkspace(workspaceId)
  const description = useBotDescription(bot)
  const { conversations } = usePegolottiConversationsMode()
  if (!bot) {
    return null
  }
  return {
    icon:
      conversations && pegolottiConversationKind(bot) ? (
        <PegolottiBotAvatar bot={bot} className="size-14 text-xl" />
      ) : (
        <BotAvatar bot={bot} className="size-14 rounded-xl text-xl" />
      ),
    name: bot.name,
    subtitle:
      description ??
      t(
        'bots.chat.emptySubtitle',
        'Ask {{name}} anything. It remembers what matters across chats.',
        { name: bot.name }
      )
  }
}
