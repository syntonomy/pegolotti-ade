import {
  PEGOLOTTI_BASKET_PLANNING_TEMPLATE,
  PEGOLOTTI_CONDITIONS_TEMPLATE,
  PEGOLOTTI_DISCOVERY_TEMPLATE,
  PEGOLOTTI_RECIPES_TEMPLATE,
  PEGOLOTTI_STOCKS_TEMPLATE,
  PEGOLOTTI_SUPPLIERS_TEMPLATE,
  PEGOLOTTI_TREASURY_TEMPLATE
} from '../../shared/bots/bot-template-catalog/pegolotti'
import { findPegolottiConditionsAssistant } from '../../shared/bots/pegolotti-conditions-role'
import { findPegolottiDiscoveryAssistant } from '../../shared/bots/pegolotti-discovery-role'
import { findPegolottiRecipesAssistant } from '../../shared/bots/pegolotti-recipes-role'
import { findPegolottiStocksAssistant } from '../../shared/bots/pegolotti-stocks-role'
import {
  findPegolottiPurchasingAssistant,
  findPegolottiSuppliersAssistant
} from '../../shared/bots/pegolotti-supplier-access'
import { findPegolottiTreasuryAssistant } from '../../shared/bots/pegolotti-treasury-role'

export const businessAssistants = {
  suppliers: { template: PEGOLOTTI_SUPPLIERS_TEMPLATE, find: findPegolottiSuppliersAssistant },
  stocks: { template: PEGOLOTTI_STOCKS_TEMPLATE, find: findPegolottiStocksAssistant },
  recipes: { template: PEGOLOTTI_RECIPES_TEMPLATE, find: findPegolottiRecipesAssistant },
  discovery: { template: PEGOLOTTI_DISCOVERY_TEMPLATE, find: findPegolottiDiscoveryAssistant },
  treasury: { template: PEGOLOTTI_TREASURY_TEMPLATE, find: findPegolottiTreasuryAssistant },
  conditions: { template: PEGOLOTTI_CONDITIONS_TEMPLATE, find: findPegolottiConditionsAssistant },
  purchasing: {
    template: PEGOLOTTI_BASKET_PLANNING_TEMPLATE,
    find: findPegolottiPurchasingAssistant
  }
} as const
