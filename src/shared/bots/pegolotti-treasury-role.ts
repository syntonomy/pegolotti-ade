import type { Bot } from '../bot-types'
import { PEGOLOTTI_TREASURY_TEMPLATE } from './bot-template-catalog/pegolotti'

export function isPegolottiTreasuryAssistant(bot: Bot): boolean {
  return bot.pegolottiManagedRole === 'treasury' && bot.templateId === PEGOLOTTI_TREASURY_TEMPLATE
}

export function findPegolottiTreasuryAssistant(bots: readonly Bot[]): Bot | undefined {
  return bots.find((bot) => isPegolottiTreasuryAssistant(bot) && !bot.firstRun)
}
