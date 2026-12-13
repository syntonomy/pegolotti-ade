import { useMemo, useSyncExternalStore } from 'react'
import { useBots } from '@/lib/bot-catalog'
import { readBotItemsNeedingOwner, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { PegolottiLog, PegolottiLogFilters } from '../../../../shared/pegolotti-logs'
import { usePegolottiLogPage } from './use-pegolotti-log-page'

export type PegolottiAgentRequests = { bot: Bot; count: number }

// A problem that has not recurred for a month no longer waits on the owner.
const OPEN_LOGS: PegolottiLogFilters = { resolution: 'open', periodDays: 30 }

function isPegolottiAgent(bot: Bot): boolean {
  return Boolean(bot.pegolottiManagedRole || bot.templateId?.startsWith('pegolotti-'))
}

/** Each Pegolotti agent's Needs you count, as its host's last list read counted it. */
export function usePegolottiAgentRequests(): PegolottiAgentRequests[] {
  const bots = useBots()
  const agents = useMemo(() => bots.filter(isPegolottiAgent), [bots])
  const counts = useSyncExternalStore(subscribeToBotChanges, () =>
    agents.map((bot) => readBotItemsNeedingOwner(bot) ?? 0).join(',')
  )
  return useMemo(() => {
    const values = counts.split(',').map(Number)
    return agents
      .map((bot, index) => ({ bot, count: values[index] ?? 0 }))
      .filter(({ count }) => count > 0)
  }, [agents, counts])
}

/** The open journal episodes, read again whenever the journal changes. */
export function usePegolottiOpenLogs(
  api: Pick<NonNullable<Window['api']['pegolotti']>, 'logs' | 'onLogsChange'> | undefined
): { items: PegolottiLog[]; hasMore: boolean } | null {
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const { page } = usePegolottiLogPage(api ?? noLogs, api ? profileId : null, OPEN_LOGS, 0, false)
  return page
}

const noLogs: Pick<NonNullable<Window['api']['pegolotti']>, 'logs' | 'onLogsChange'> = {
  logs: async () => ({ items: [], hasMore: false }),
  onLogsChange: () => () => {}
}

/** What waits on the owner: agent requests plus journal entries that need an action from them. */
export function usePegolottiOwnerAttentionCount(): number {
  const requests = usePegolottiAgentRequests()
  const logs = usePegolottiOpenLogs(window.api?.pegolotti)
  const actions = logs?.items.filter(isOwnerAction).length ?? 0
  return requests.reduce((total, { count }) => total + count, actions)
}

export function isOwnerAction(log: PegolottiLog): boolean {
  return log.category === 'action' && !log.connectorReview
}
