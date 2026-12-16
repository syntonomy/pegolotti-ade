import type { Bot } from '../../../../shared/bot-types'
import {
  PEGOLOTTI_BASKET_PLANNING_TEMPLATE,
  PEGOLOTTI_CONDITIONS_TEMPLATE,
  PEGOLOTTI_INVOICES_TEMPLATE,
  PEGOLOTTI_ORDERS_TEMPLATE,
  PEGOLOTTI_PRICE_WATCH_TEMPLATE,
  PEGOLOTTI_PRODUCTS_TEMPLATE,
  PEGOLOTTI_SUPPLIERS_TEMPLATE
} from '../../../../shared/bots/bot-template-catalog/pegolotti'
import type { PegolottiWebTeamChannel } from '../../../../shared/pegolotti-mobile'

const readableRoles: Partial<Record<NonNullable<Bot['pegolottiManagedRole']>, string>> = {
  invoices: PEGOLOTTI_INVOICES_TEMPLATE,
  orders: PEGOLOTTI_ORDERS_TEMPLATE,
  suppliers: PEGOLOTTI_SUPPLIERS_TEMPLATE,
  'price-watch': PEGOLOTTI_PRICE_WATCH_TEMPLATE,
  purchasing: PEGOLOTTI_BASKET_PLANNING_TEMPLATE,
  conditions: PEGOLOTTI_CONDITIONS_TEMPLATE
}

export function readPegolottiWebTeamChannels(bots: readonly Bot[]): PegolottiWebTeamChannel[] {
  const channels = new Map<string, PegolottiWebTeamChannel>()
  for (const { pegolottiManagedRole, templateId, name, chatSessionId, firstRun } of bots) {
    // A supplier's own agent has no template: its conversation is the supplier's channel.
    const supported =
      pegolottiManagedRole === 'supplier-agent' ||
      (templateId &&
        (pegolottiManagedRole
          ? readableRoles[pegolottiManagedRole] === templateId
          : templateId === PEGOLOTTI_PRODUCTS_TEMPLATE))
    if (!firstRun && chatSessionId && supported) {
      channels.set(chatSessionId, { sessionId: chatSessionId, name: name.slice(0, 160) })
    }
  }
  return [...channels.values()].sort((left, right) => left.name.localeCompare(right.name, 'fr'))
}
