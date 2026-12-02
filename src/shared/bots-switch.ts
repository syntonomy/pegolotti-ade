// Settings › Bots › Enable bots: on unless turned off, so a profile saved before the setting has bots.
import type { GlobalSettings } from './settings/global-settings-types'
import type { Bot } from './bot-types'
import { LOCAL_EXECUTION_HOST_ID } from './execution-host/execution-host'

export const BOTS_DISABLED_CODE = 'bots_disabled'

export const BOTS_DISABLED_MESSAGE =
  'Bots are turned off in Settings › Bots. Turn on Enable bots there to create or use a bot.'

export class BotsDisabledError extends Error {
  readonly code = BOTS_DISABLED_CODE

  constructor() {
    super(BOTS_DISABLED_MESSAGE)
    this.name = 'BotsDisabledError'
  }
}

export function isBotsEnabled(
  settings: Pick<GlobalSettings, 'botsEnabled'> | null | undefined
): boolean {
  return settings?.botsEnabled !== false
}

export function isProtectedPegolottiAssistant(
  bot: Pick<Bot, 'hostId' | 'pegolottiManagedRole'>,
  pegolottiDesktop: boolean | undefined
): boolean {
  return (
    pegolottiDesktop === true &&
    bot.hostId === LOCAL_EXECUTION_HOST_ID &&
    bot.pegolottiManagedRole === 'main-assistant'
  )
}
