import type { Bot } from '../bot-types'
import { distributionChannel } from '../distribution/distribution-policy'
import { LOCAL_EXECUTION_HOST_ID } from '../execution-host/execution-host'
import { isPegolottiBotTemplate } from './bot-template-catalog/pegolotti'

export const pegolottiAssistantPermissionMode =
  distributionChannel === 'mac-app-store' ? 'ask' : 'full-access'

export function isPegolottiAssistantPermissionMode(mode: unknown): boolean {
  return mode === 'ask' || (mode === 'full-access' && distributionChannel !== 'mac-app-store')
}

export function isPegolottiAssistantBot(bot: Bot | null | undefined): bot is Bot {
  return Boolean(bot && (bot.pegolottiManagedRole || isPegolottiBotTemplate(bot.templateId)))
}

export function usesPegolottiFullAccess(bot: Bot | null | undefined): boolean {
  return Boolean(
    bot &&
    pegolottiAssistantPermissionMode === 'full-access' &&
    bot.agent === 'codex' &&
    bot.hostId === LOCAL_EXECUTION_HOST_ID &&
    !bot.firstRun &&
    isPegolottiAssistantBot(bot)
  )
}
