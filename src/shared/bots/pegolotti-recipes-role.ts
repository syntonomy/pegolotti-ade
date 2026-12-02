import type { Bot } from '../bot-types'
import { PEGOLOTTI_RECIPES_TEMPLATE } from './bot-template-catalog/pegolotti'

export function findPegolottiRecipesAssistant(bots: readonly Bot[]): Bot | undefined {
  return bots.find(
    (bot) =>
      bot.pegolottiManagedRole === 'recipes' &&
      bot.templateId === PEGOLOTTI_RECIPES_TEMPLATE &&
      !bot.firstRun
  )
}
