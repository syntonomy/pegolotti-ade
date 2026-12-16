import { isPegolottiAssistantPermissionMode } from './pegolotti-assistant-permissions'
import type { Bot } from '../bot-types'
import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../pegolotti'
import {
  PEGOLOTTI_BASKET_PLANNING_TEMPLATE,
  PEGOLOTTI_INVOICES_TEMPLATE,
  PEGOLOTTI_ORDERS_TEMPLATE,
  PEGOLOTTI_PRICE_WATCH_TEMPLATE,
  PEGOLOTTI_PRODUCTS_TEMPLATE,
  PEGOLOTTI_PURCHASING_TEMPLATE,
  PEGOLOTTI_SUPPLIERS_TEMPLATE
} from './bot-template-catalog/pegolotti'
import { isPegolottiTreasuryAssistant } from './pegolotti-treasury-role'

export function isGeneralPegolottiAssistant(bot: Bot): boolean {
  return (
    bot.pegolottiManagedRole === 'main-assistant' || bot.pegolottiManagedRole === 'custom-assistant'
  )
}

/** The one supplier a dedicated supplier agent speaks for. */
export function pegolottiSupplierAgentSupplierId(bot: Bot): PegolottiLiveSupplierId | undefined {
  if (bot.pegolottiManagedRole !== 'supplier-agent') {
    return undefined
  }
  const granted = Object.entries(bot.pegolottiConnectorReadAccess ?? {})
    .filter(([, enabled]) => enabled === true)
    .map(([id]) => id)
  return granted.length === 1 && isPegolottiLiveSupplierId(granted[0]) ? granted[0] : undefined
}

export function findPegolottiSupplierAgent(
  bots: readonly Bot[],
  supplierId: PegolottiLiveSupplierId
): Bot | undefined {
  return bots.find((bot) => pegolottiSupplierAgentSupplierId(bot) === supplierId && !bot.firstRun)
}

export function isPegolottiInvoicesAssistant(bot: Bot): boolean {
  return isPegolottiDocumentAssistant(bot, 'invoices')
}

export function isPegolottiPriceWatchAssistant(bot: Bot): boolean {
  return (
    bot.templateId === PEGOLOTTI_PRICE_WATCH_TEMPLATE &&
    (!bot.pegolottiManagedRole || bot.pegolottiManagedRole === 'price-watch')
  )
}

export function isPegolottiSuppliersAssistant(bot: Bot): boolean {
  return bot.templateId === PEGOLOTTI_SUPPLIERS_TEMPLATE && bot.pegolottiManagedRole === 'suppliers'
}

export function findPegolottiSuppliersAssistant(bots: readonly Bot[]): Bot | undefined {
  return bots.find((bot) => isPegolottiSuppliersAssistant(bot) && !bot.firstRun)
}

export function isPegolottiPurchasingAssistant(bot: Bot): boolean {
  return (
    bot.templateId === PEGOLOTTI_BASKET_PLANNING_TEMPLATE &&
    bot.pegolottiManagedRole === 'purchasing'
  )
}

export function findPegolottiPurchasingAssistant(bots: readonly Bot[]): Bot | undefined {
  return bots.find((bot) => isPegolottiPurchasingAssistant(bot) && !bot.firstRun)
}

export const PEGOLOTTI_DOCUMENT_ROLES = {
  invoices: PEGOLOTTI_INVOICES_TEMPLATE,
  orders: PEGOLOTTI_ORDERS_TEMPLATE
} as const

export type PegolottiDocumentRole = keyof typeof PEGOLOTTI_DOCUMENT_ROLES

export function isPegolottiDocumentAssistant(bot: Bot, role: PegolottiDocumentRole): boolean {
  return (
    bot.templateId === PEGOLOTTI_DOCUMENT_ROLES[role] &&
    (!bot.pegolottiManagedRole || bot.pegolottiManagedRole === role)
  )
}

export function findPegolottiInvoicesAssistant(bots: readonly Bot[]): Bot | undefined {
  return findPegolottiDocumentAssistant(bots, 'invoices')
}

export function findPegolottiDocumentAssistant(
  bots: readonly Bot[],
  role: PegolottiDocumentRole
): Bot | undefined {
  const ordered = bots
    .filter((bot) => isPegolottiDocumentAssistant(bot, role) && !bot.firstRun)
    .toSorted(
      (first, second) => first.createdAt - second.createdAt || first.id.localeCompare(second.id)
    )
  return ordered.find((bot) => bot.pegolottiManagedRole === role) ?? ordered[0]
}

export function hasNativeSupplierReadAccess(bot: Bot): boolean {
  return (
    bot.agent === 'codex' &&
    isPegolottiAssistantPermissionMode(bot.permissionMode) &&
    !bot.firstRun &&
    (bot.pegolottiManagedRole === 'main-assistant' ||
      isPegolottiInvoicesAssistant(bot) ||
      isPegolottiDocumentAssistant(bot, 'orders') ||
      isPegolottiPriceWatchAssistant(bot) ||
      bot.templateId === PEGOLOTTI_PRODUCTS_TEMPLATE ||
      isPegolottiSuppliersAssistant(bot) ||
      isPegolottiPurchasingAssistant(bot) ||
      isPegolottiTreasuryAssistant(bot))
  )
}

export function hasPegolottiSupplierReadAccess(bot: Bot, supplierId: unknown): boolean {
  return (
    isPegolottiLiveSupplierId(supplierId) &&
    (hasNativeSupplierReadAccess(bot) || bot.pegolottiConnectorReadAccess?.[supplierId] === true)
  )
}

export function canSetPegolottiSupplierReadAccess(bot: Bot, enabled: boolean): boolean {
  // Its single supplier is its identity, not a grant the owner toggles.
  if (bot.pegolottiManagedRole === 'supplier-agent') {
    return false
  }
  if (hasNativeSupplierReadAccess(bot)) {
    return enabled
  }
  return (
    bot.agent === 'codex' &&
    (isGeneralPegolottiAssistant(bot) ||
      bot.templateId === PEGOLOTTI_PRODUCTS_TEMPLATE ||
      isPegolottiPriceWatchAssistant(bot) ||
      (isPegolottiSuppliersAssistant(bot) &&
        isPegolottiAssistantPermissionMode(bot.permissionMode)) ||
      (isPegolottiPurchasingAssistant(bot) &&
        isPegolottiAssistantPermissionMode(bot.permissionMode)) ||
      (isPegolottiTreasuryAssistant(bot) &&
        isPegolottiAssistantPermissionMode(bot.permissionMode)) ||
      (bot.pegolottiManagedRole === 'invoices' && isPegolottiInvoicesAssistant(bot)) ||
      isPegolottiDocumentAssistant(bot, 'orders') ||
      bot.templateId === PEGOLOTTI_PURCHASING_TEMPLATE ||
      (!enabled && Object.values(bot.pegolottiConnectorReadAccess ?? {}).includes(true)))
  )
}
