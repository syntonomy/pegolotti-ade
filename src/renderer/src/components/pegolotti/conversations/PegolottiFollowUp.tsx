import { useState } from 'react'
import { useBots } from '@/lib/bot-catalog'
import type { Bot } from '../../../../../shared/bot-types'
import { usePegolottiConversationActivity } from './pegolotti-conversation-activity'
import { PegolottiFollowUpView } from './PegolottiFollowUpView'

export function PegolottiFollowUp({
  onOpen,
  onOpenWatch
}: {
  onOpen: (bot: Bot) => void
  onOpenWatch: (productId: string) => void
}): React.JSX.Element {
  const bots = useBots()
  const conversations = usePegolottiConversationActivity()
  const [now] = useState(Date.now)
  return (
    <PegolottiFollowUpView
      conversations={conversations}
      now={now}
      onOpen={(conversation) => {
        const bot = bots.find(({ id }) => id === conversation.botId)
        if (conversation.productId) {
          onOpenWatch(conversation.productId)
        } else if (bot) {
          onOpen(bot)
        }
      }}
    />
  )
}
