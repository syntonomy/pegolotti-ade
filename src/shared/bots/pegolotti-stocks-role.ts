import type { Bot } from '../bot-types'
import { PEGOLOTTI_STOCKS_TEMPLATE } from './bot-template-catalog/pegolotti'

export function isPegolottiStocksAssistant(bot: Bot): boolean {
  return (
    bot.pegolottiManagedRole === 'stocks' &&
    bot.templateId === PEGOLOTTI_STOCKS_TEMPLATE &&
    !bot.firstRun
  )
}

export function findPegolottiStocksAssistant(bots: readonly Bot[]): Bot | undefined {
  return bots.find(isPegolottiStocksAssistant)
}
