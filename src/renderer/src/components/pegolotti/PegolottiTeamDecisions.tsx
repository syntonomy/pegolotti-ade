import { Suspense, useState } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useBots, useListedBotItemsNeedingOwner } from '@/lib/bot-catalog'
import { botRefKey, type BotRef } from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { useTranslate } from '@/i18n/use-translate'

const BotActivityPanel = lazy(() => import('../bots/BotActivityPanel'))

function assistantValue(assistant: BotRef): string {
  return JSON.stringify([assistant.hostId, assistant.id])
}

function DecisionAssistantOption({ assistant }: { assistant: Bot }) {
  const t = useTranslate()
  const count = useListedBotItemsNeedingOwner(assistant)
  return (
    <SelectItem value={assistantValue(assistant)}>
      {assistant.name}
      {count
        ? t('pegolotti.desktop.c519d60ad1b2', ' · {{value0}} to process', { value0: count })
        : ''}
    </SelectItem>
  )
}

export function PegolottiTeamDecisions({ current }: { current: Bot }) {
  const t = useTranslate()
  const switching = useAppStore((state) => state.orcaProfileSwitching)
  const bots = useBots(!switching)
  const [selection, setSelection] = useState(() => assistantValue(current))
  const currentKey = assistantValue(current)
  const assistants = bots.some((bot) => assistantValue(bot) === currentKey)
    ? bots
    : [current, ...bots]
  const selected = assistants.find((bot) => assistantValue(bot) === selection) ?? current
  const selectedKey = assistantValue(selected)

  if (switching) {
    return null
  }
  return (
    <>
      <div className="border-b border-border px-3 pb-3">
        <Select value={selectedKey} onValueChange={setSelection}>
          <SelectTrigger
            size="sm"
            className="w-full"
            aria-label={t('pegolotti.desktop.b2df88175465', 'Responsible assistant')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            {assistants.map((assistant) => (
              <DecisionAssistantOption key={botRefKey(assistant)} assistant={assistant} />
            ))}
          </SelectContent>
        </Select>
      </div>
      <Suspense fallback={null}>
        <BotActivityPanel key={selectedKey} assistant={selected} guided needsYouOnly />
      </Suspense>
    </>
  )
}
