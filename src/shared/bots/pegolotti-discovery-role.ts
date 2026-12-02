import type { Bot } from '../bot-types'
import { PEGOLOTTI_DISCOVERY_TEMPLATE } from './bot-template-catalog/pegolotti'

export function findPegolottiDiscoveryAssistant(bots: readonly Bot[]): Bot | undefined {
  return bots.find(
    (bot) =>
      bot.pegolottiManagedRole === 'discovery' &&
      bot.templateId === PEGOLOTTI_DISCOVERY_TEMPLATE &&
      !bot.firstRun
  )
}
