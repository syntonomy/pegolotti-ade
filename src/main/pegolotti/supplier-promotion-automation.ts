import {
  isFinalAutomationRunStatus,
  type AutomationRun,
  type AutomationDispatchResult
} from '../../shared/automations/history/automation-run'
import { buildAutomationRrule } from '../../shared/automations/scheduling/automation-schedule-occurrences'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiPromotionDailyCheck } from '../../shared/pegolotti-catalogue'
import type { Store } from '../persistence/loading-store/store'
import type { PegolottiService } from './index'
import { readSupplierAutomation, supplierCollectionMinute } from './supplier-automation'

type Result = Omit<AutomationDispatchResult, 'runId'>

export async function provisionSupplierPromotionAutomation(
  store: Store,
  service: PegolottiService,
  supplierId: PegolottiLiveSupplierId
): Promise<boolean> {
  const promotions = service.commerce.promotions
  if (
    !store.isPegolottiDesktopProfile() ||
    !service.liveSupplierIds().includes(supplierId) ||
    !promotions?.supports(supplierId) ||
    (await promotions.observations.hasProvisionedSchedule(supplierId))
  ) {
    return false
  }
  const create = !readSupplierAutomation(store, supplierId, 'promotions')
  if (create) {
    store.createAutomation({
      creationKey: `pegolotti:supplier-promotions:${supplierId}:v1`,
      action: { kind: 'supplier-collection', supplierId, scope: 'promotions' },
      name: `Promotions · ${service.supplierName(supplierId)}`,
      prompt: '',
      agentId: 'codex',
      projectId: '',
      workspaceMode: 'existing',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      timezoneExplicit: true,
      rrule: buildAutomationRrule({
        preset: 'daily',
        hour: 6,
        minute: supplierCollectionMinute(supplierId)
      }),
      dtstart: Date.now(),
      missedRunGraceMinutes: 23 * 60,
      enabled: true
    })
    await store.flushPendingOrThrowAsync({ drainToStableGeneration: false })
  }
  await promotions.observations.markScheduleProvisioned(supplierId)
  return create
}

function promotionResult(check: PegolottiPromotionDailyCheck | null): Result {
  if (!check) {
    return {
      status: 'dispatch_failed',
      error: 'Aucun résultat du portail n’a été enregistré pour ce relevé.'
    }
  }
  if (check.status === 'failed') {
    return { status: 'dispatch_failed', error: 'Le relevé des promotions n’a pas abouti.' }
  }
  if (check.status === 'needs_login') {
    return {
      status: 'skipped_needs_interactive_auth',
      error: 'Vérifie la connexion du fournisseur avant de relever les promotions.'
    }
  }
  const count = check.count
  const coverage =
    check.coverage === 'listed' ? 'Sélection du portail vérifiée.' : 'Couverture partielle.'
  return {
    status: 'completed',
    outputSnapshot: {
      format: 'plain_text',
      content:
        count === null
          ? 'Le nombre d’offres de ce relevé n’a pas été conservé.'
          : `${count} offre${count === 1 ? '' : 's'} relevée${count === 1 ? '' : 's'}. ${coverage}`,
      capturedAt: Date.parse(check.checkedAt),
      truncated: false
    }
  }
}

export async function dispatchSupplierPromotionCheck(
  service: PegolottiService,
  supplierId: PegolottiLiveSupplierId,
  run: AutomationRun
): Promise<Result> {
  if (run.trigger === 'event') {
    return { status: 'skipped_unavailable', error: 'Ce déclencheur fournisseur est indisponible.' }
  }
  const promotions = service.commerce.promotions
  if (!service.liveSupplierIds().includes(supplierId) || !promotions?.supports(supplierId)) {
    return {
      status: 'skipped_unavailable',
      error: 'Le connecteur ne fournit pas de relevé des promotions.'
    }
  }
  const check = await promotions.run(supplierId, run.id, run.trigger !== 'manual')
  return check
    ? promotionResult(check)
    : { status: 'skipped_unavailable', error: 'Le portail est utilisé par une autre collecte.' }
}

export async function recoverSupplierPromotionCheck(
  service: PegolottiService,
  supplierId: PegolottiLiveSupplierId,
  runId: string
): Promise<Result> {
  return promotionResult(
    (await service.commerce.promotions?.observations.receipt(supplierId, runId)) ?? null
  )
}

export async function settleRecordedSupplierPromotionRuns(
  store: Store,
  service: PegolottiService,
  supplierId: PegolottiLiveSupplierId
): Promise<void> {
  const automation = readSupplierAutomation(store, supplierId, 'promotions')
  const observations = service.commerce.promotions?.observations
  if (!automation || !observations || !store.isPegolottiDesktopProfile()) {
    return
  }
  let changed = false
  for (const run of store.listAutomationRuns(automation.id)) {
    if (run.automationId !== automation.id || isFinalAutomationRunStatus(run.status)) {
      continue
    }
    const receipt = await observations.receipt(supplierId, run.id)
    if (receipt) {
      store.updateAutomationRun({ runId: run.id, ...promotionResult(receipt) })
      changed = true
    }
  }
  if (changed) {
    await store.flushPendingOrThrowAsync({ drainToStableGeneration: false })
  }
}
