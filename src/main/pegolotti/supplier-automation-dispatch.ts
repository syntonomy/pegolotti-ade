import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import { isPegolottiAutomatedSupplierId } from '../../shared/pegolotti'
import type { Store } from '../persistence/loading-store/store'
import type { PegolottiService } from './index'
import {
  dispatchSupplierCollection,
  readSupplierAutomation,
  recoverSupplierCollection
} from './supplier-automation'
import {
  dispatchSupplierPromotionCheck,
  recoverSupplierPromotionCheck
} from './supplier-promotion-automation'

export function bindSupplierAutomationDispatch(
  readStore: () => Store | null,
  readService: () => PegolottiService
) {
  function target(automation: Automation, run: AutomationRun) {
    const store = readStore()
    const id = automation.action?.kind === 'supplier-collection' && automation.action.supplierId
    if (
      !store?.isPegolottiDesktopProfile() ||
      run.automationId !== automation.id ||
      !isPegolottiAutomatedSupplierId(id) ||
      readSupplierAutomation(store, id, automation.action?.scope)?.id !== automation.id
    ) {
      throw new Error('Cette collecte fournisseur est indisponible sur cet hôte.')
    }
    return { id, service: readService(), promotions: automation.action?.scope === 'promotions' }
  }

  return {
    async dispatch(automation: Automation, run: AutomationRun) {
      const { id, service, promotions } = target(automation, run)
      if (!service.liveSupplierIds().includes(id)) {
        return {
          status: 'skipped_unavailable',
          error: 'Ce connecteur fournisseur est retiré.'
        } as const
      }
      return promotions
        ? dispatchSupplierPromotionCheck(service, id, run)
        : dispatchSupplierCollection(service, id, run)
    },
    async recover(automation: Automation, run: AutomationRun) {
      const { id, service, promotions } = target(automation, run)
      return promotions
        ? recoverSupplierPromotionCheck(service, id, run.id)
        : recoverSupplierCollection(service, id, run.id)
    }
  }
}
