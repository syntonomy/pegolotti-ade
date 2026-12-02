import type { Bot } from '../bot-types'
import { PEGOLOTTI_CONDITIONS_TEMPLATE } from './bot-template-catalog/pegolotti'

export function findPegolottiConditionsAssistant(bots: readonly Bot[]): Bot | undefined {
  return bots.find(
    (bot) =>
      bot.pegolottiManagedRole === 'conditions' &&
      bot.templateId === PEGOLOTTI_CONDITIONS_TEMPLATE &&
      !bot.firstRun
  )
}
