import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { resolve } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import {
  PEGOLOTTI_BASKET_PLANNING_TEMPLATE,
  PEGOLOTTI_CONDITIONS_TEMPLATE,
  PEGOLOTTI_DISCOVERY_TEMPLATE,
  PEGOLOTTI_CONNECTIONS_TEMPLATE,
  PEGOLOTTI_PRODUCTS_TEMPLATE,
  PEGOLOTTI_PURCHASING_TEMPLATE,
  PEGOLOTTI_RECIPES_TEMPLATE,
  PEGOLOTTI_STOCKS_TEMPLATE,
  PEGOLOTTI_TREASURY_TEMPLATE,
  PEGOLOTTI_SUPPLIERS_TEMPLATE
} from '../../shared/bots/bot-template-catalog/pegolotti'
import { findPegolottiConditionsAssistant } from '../../shared/bots/pegolotti-conditions-role'
import { findPegolottiDiscoveryAssistant } from '../../shared/bots/pegolotti-discovery-role'
import { findPegolottiRecipesAssistant } from '../../shared/bots/pegolotti-recipes-role'
import {
  findPegolottiPurchasingAssistant,
  findPegolottiSuppliersAssistant,
  hasNativeSupplierReadAccess,
  isGeneralPegolottiAssistant,
  isPegolottiDocumentAssistant,
  isPegolottiInvoicesAssistant,
  isPegolottiPriceWatchAssistant,
  pegolottiSupplierAgentSupplierId
} from '../../shared/bots/pegolotti-supplier-access'
import { findPegolottiStocksAssistant } from '../../shared/bots/pegolotti-stocks-role'
import { findPegolottiTreasuryAssistant } from '../../shared/bots/pegolotti-treasury-role'
import type { PegolottiSupplierToolScope } from '../bots/pegolotti-supplier-tool'
import { mainProcessState as state } from './main-process-state'

type AgentToolScope =
  | PegolottiSupplierToolScope
  | 'purchasing'
  | 'conditions'
  | 'stocks'
  | 'recipes'
  | 'treasury'
  | 'discovery'

function supplierToolScope(bot: Bot, bots: readonly Bot[]): AgentToolScope | null {
  const canUseTools =
    bot.agent === 'codex' && isPegolottiAssistantPermissionMode(bot.permissionMode)
  if (bot.pegolottiManagedRole === 'supplier-agent') {
    return canUseTools && pegolottiSupplierAgentSupplierId(bot) ? 'all' : null
  }
  if (bot.templateId === PEGOLOTTI_DISCOVERY_TEMPLATE || bot.pegolottiManagedRole === 'discovery') {
    return canUseTools && findPegolottiDiscoveryAssistant(bots)?.id === bot.id ? 'discovery' : null
  }
  if (bot.templateId === PEGOLOTTI_STOCKS_TEMPLATE || bot.pegolottiManagedRole === 'stocks') {
    return canUseTools && findPegolottiStocksAssistant(bots)?.id === bot.id ? 'stocks' : null
  }
  if (bot.templateId === PEGOLOTTI_RECIPES_TEMPLATE || bot.pegolottiManagedRole === 'recipes') {
    return canUseTools && findPegolottiRecipesAssistant(bots)?.id === bot.id ? 'recipes' : null
  }
  if (bot.templateId === PEGOLOTTI_TREASURY_TEMPLATE || bot.pegolottiManagedRole === 'treasury') {
    return canUseTools && findPegolottiTreasuryAssistant(bots)?.id === bot.id ? 'treasury' : null
  }
  if (
    bot.templateId === PEGOLOTTI_CONDITIONS_TEMPLATE ||
    bot.pegolottiManagedRole === 'conditions'
  ) {
    return canUseTools && findPegolottiConditionsAssistant(bots)?.id === bot.id
      ? 'conditions'
      : null
  }
  if (
    bot.templateId === PEGOLOTTI_BASKET_PLANNING_TEMPLATE ||
    bot.pegolottiManagedRole === 'purchasing'
  ) {
    return canUseTools && findPegolottiPurchasingAssistant(bots)?.id === bot.id
      ? 'purchasing'
      : null
  }
  if (bot.templateId === PEGOLOTTI_SUPPLIERS_TEMPLATE || bot.pegolottiManagedRole === 'suppliers') {
    return canUseTools && findPegolottiSuppliersAssistant(bots)?.id === bot.id ? 'suppliers' : null
  }
  if (bot.templateId === PEGOLOTTI_PRODUCTS_TEMPLATE) {
    return canUseTools ? 'products' : null
  }
  if (bot.templateId === PEGOLOTTI_CONNECTIONS_TEMPLATE) {
    return 'connection'
  }
  const hasAccess =
    hasNativeSupplierReadAccess(bot) ||
    Object.values(bot.pegolottiConnectorReadAccess ?? {}).includes(true)
  if (isGeneralPegolottiAssistant(bot)) {
    if (hasAccess) {
      return 'all'
    }
    return bot.pegolottiManagedRole === 'main-assistant' ? 'connection' : null
  }
  if (isPegolottiInvoicesAssistant(bot)) {
    return 'invoices'
  }
  if (isPegolottiDocumentAssistant(bot, 'orders')) {
    return 'orders'
  }
  if (isPegolottiPriceWatchAssistant(bot)) {
    return canUseTools ? 'price-watch' : null
  }
  return (bot.templateId === PEGOLOTTI_PURCHASING_TEMPLATE && !bot.pegolottiManagedRole) ||
    hasAccess
    ? 'prices'
    : null
}

export function authorizePegolottiAgentTool(
  botId: string,
  folder: string
): { profileId: string; tools: AgentToolScope; bot: Bot } | null {
  const profileId = state.activeOrcaProfile?.profile.id
  const controller = state.runtime?.bots
  if (!profileId || !controller?.enabled()) {
    return null
  }
  const bots = controller.list()
  const bot = bots.find((entry) => entry.id === botId)
  if (!bot || bot.paused) {
    return null
  }
  const tools = supplierToolScope(bot, bots)
  if (!tools) {
    return null
  }
  const workspace = state.store?.getFolderWorkspace(bot.folderWorkspaceId)
  if (
    !workspace?.folderPath ||
    workspace.connectionId ||
    resolve(workspace.folderPath) !== folder
  ) {
    return null
  }
  return { profileId, tools, bot }
}
