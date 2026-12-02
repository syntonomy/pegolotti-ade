import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { PegolottiLiveSupplierId, PegolottiSnapshot } from '../../shared/pegolotti'
import type { Store } from '../persistence/loading-store/store'
import type { PegolottiService } from './index'
import { readSupplierAutomation } from './supplier-automation'

export type SupplierCollectionAcknowledgement = Pick<
  AutomationRun,
  'id' | 'automationId' | 'status'
>

export function readNativeSupplierCollectionHistory(
  store: Pick<Store, 'listAutomations' | 'listAutomationRunsPage'> | null,
  supplierId: PegolottiLiveSupplierId
) {
  const automation = store && readSupplierAutomation(store, supplierId)
  if (!store || !automation) {
    return null
  }
  const runs = store.listAutomationRunsPage(automation.id, 3).runs
  return {
    id: automation.id,
    enabled: automation.enabled,
    runs: runs.map(({ id, status, trigger, scheduledFor, supplierCollection }) => ({
      id,
      status,
      trigger,
      scheduledFor,
      supplierCollection
    }))
  }
}

type SupplierCollectionNowContext = {
  store: Pick<Store, 'listAutomations'> | null
  service: Pick<PegolottiService, 'sync'>
  runAutomationNow?: (automationId: string) => Promise<SupplierCollectionAcknowledgement>
  isCurrentProfile: () => boolean
}

export async function runSupplierCollectionNow(
  supplierId: PegolottiLiveSupplierId,
  context: SupplierCollectionNowContext
): Promise<
  | { kind: 'automation'; run: SupplierCollectionAcknowledgement }
  | { kind: 'local'; snapshot: PegolottiSnapshot }
> {
  const requireCurrentProfile = () => {
    if (!context.isCurrentProfile()) {
      throw new Error('Le profil Pegolotti a changé.')
    }
  }
  requireCurrentProfile()
  const automation = context.store && readSupplierAutomation(context.store, supplierId)
  if (!automation) {
    const snapshot = await context.service.sync(supplierId)
    requireCurrentProfile()
    return { kind: 'local', snapshot }
  }
  if (!context.runAutomationNow) {
    throw new Error('Le suivi fournisseur est en cours de démarrage.')
  }
  const run = await context.runAutomationNow(automation.id)
  requireCurrentProfile()
  if (run.automationId !== automation.id) {
    throw new Error('L’exécution ne correspond pas au suivi de ce fournisseur.')
  }
  return {
    kind: 'automation',
    run: { id: run.id, automationId: run.automationId, status: run.status }
  }
}
