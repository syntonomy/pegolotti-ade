import type { Bot } from '../bot-types'
import { distributionChannel } from '../distribution/distribution-policy'
import { LOCAL_EXECUTION_HOST_ID } from '../execution-host/execution-host'
import type { AgentSessionConversationView } from '../agent-session/lifecycle/leases/agent-session-conversation-view'
import { isPegolottiBotTemplate } from './bot-template-catalog/pegolotti'

export function usesPegolottiNativeTools(
  record: Pick<AgentSessionConversationView, 'provider'> & {
    location: Partial<
      Pick<AgentSessionConversationView['location'], 'executionHostId' | 'wslDistro'>
    >
  },
  bot: Partial<Pick<Bot, 'pegolottiManagedRole' | 'templateId'>> | null | undefined
): boolean {
  return (
    distributionChannel === 'mac-app-store' &&
    record.provider === 'codex' &&
    Boolean(bot && (bot.pegolottiManagedRole || isPegolottiBotTemplate(bot.templateId))) &&
    record.location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
    record.location.wslDistro === null
  )
}
