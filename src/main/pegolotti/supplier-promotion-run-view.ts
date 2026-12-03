import { getAutomationRunListedAt } from '../../shared/automations/history/automation-run'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiPromotionRunCard } from '../../shared/pegolotti-promotion-run-card'
import type { Store } from '../persistence/loading-store/store'
import type { PegolottiService } from './index'
import { readSupplierAutomation } from './supplier-automation'

export async function readSupplierPromotionRun(
  store: Pick<Store, 'listAutomations' | 'listAutomationRuns' | 'isPegolottiDesktopProfile'>,
  service: Pick<PegolottiService, 'liveSupplierIds' | 'commerce' | 'supplierName'>,
  profileId: string,
  supplierId: PegolottiLiveSupplierId,
  runId?: string
): Promise<PegolottiPromotionRunCard | null> {
  if (!store.isPegolottiDesktopProfile() || !service.liveSupplierIds().includes(supplierId)) {
    return null
  }
  const automation = readSupplierAutomation(store, supplierId, 'promotions')
  if (!automation || automation.executionTargetType !== 'local') {
    return null
  }
  const runs = store.listAutomationRuns(automation.id)
  const run = runId ? runs.find((candidate) => candidate.id === runId) : runs[0]
  if (!run || run.automationId !== automation.id) {
    return null
  }
  const receipt =
    (await service.commerce.promotions?.observations.receipt(supplierId, run.id)) ?? null
  return {
    kind: 'promotion-run',
    profileId,
    supplierId,
    supplierName: service.supplierName(supplierId),
    automationId: automation.id,
    runId: run.id,
    scheduledAt: new Date(getAutomationRunListedAt(run)).toISOString(),
    nativeStatus: run.status,
    receipt: receipt && {
      status: receipt.status,
      provenance: receipt.provenance,
      checkedAt: receipt.checkedAt,
      lastSuccessAt: receipt.lastSuccessAt,
      coverage: receipt.coverage,
      count: receipt.count,
      store: receipt.store,
      failure: receipt.failure
    }
  }
}
