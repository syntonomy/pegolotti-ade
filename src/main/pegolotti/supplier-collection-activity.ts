import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { getAutomationRunLastRunAt } from '../../shared/automations/history/automation-run'
import type {
  PegolottiSupplierWork,
  PegolottiSupplierWorkDetail
} from '../../shared/pegolotti-supplier-collection-activity'
import type { Store } from '../persistence/loading-store/store'
import type { PegolottiService } from './index'

type Observations = Pick<
  PegolottiService,
  | 'liveSupplierIds'
  | 'supplierName'
  | 'activeSupplierCollection'
  | 'commerce'
  | 'metroInvoiceBackfill'
>
type CollectionHistory = Pick<Store, 'listAutomations' | 'listAutomationRunsByAutomation'>

export async function readSupplierCollectionActivity(
  service: Observations,
  store: CollectionHistory | null
): Promise<PegolottiSupplierWork[]> {
  const suppliers = service.liveSupplierIds()
  return projectSupplierActivity(service, suppliers, store, supplierDefinitions(store, suppliers))
}

function supplierDefinitions(
  store: CollectionHistory | null,
  suppliers: readonly PegolottiLiveSupplierId[]
) {
  const activeSuppliers = new Set(suppliers)
  return (
    store?.listAutomations().flatMap((definition) => {
      const { action } = definition
      return definition.executionTargetType === 'local' &&
        action?.kind === 'supplier-collection' &&
        activeSuppliers.has(action.supplierId)
        ? [
            {
              definition,
              supplierId: action.supplierId,
              kind: action.scope ?? ('collection' as const)
            }
          ]
        : []
    }) ?? []
  )
}

async function projectSupplierActivity(
  service: Observations,
  suppliers: readonly PegolottiLiveSupplierId[],
  store: CollectionHistory | null,
  definitions: ReturnType<typeof supplierDefinitions>
): Promise<PegolottiSupplierWork[]> {
  const localRuns = new Set<string>()
  const result = (
    await Promise.all(suppliers.map((supplierId) => localWork(service, supplierId, localRuns)))
  ).flat()
  const automationByWork = new Map<string, NonNullable<PegolottiSupplierWork['automation']>>()
  const runs = definitions.length
    ? store?.listAutomationRunsByAutomation(definitions.map(({ definition }) => definition.id))
    : undefined
  for (const {
    definition: { id },
    supplierId,
    kind
  } of definitions) {
    for (const run of runs?.get(id) ?? []) {
      const key = workKey(supplierId, kind, run.id)
      const recordedAt = getAutomationRunLastRunAt(run)
      if (run.automationId !== id) {
        continue
      }
      automationByWork.set(key, { id, runId: run.id })
      if (
        !localRuns.has(localRunKey(supplierId, run.id)) &&
        (run.status === 'pending' || run.status === 'dispatching')
      ) {
        result.push({
          key,
          supplierId,
          supplierName: service.supplierName(supplierId),
          kind,
          phase: run.status === 'pending' ? 'queued' : 'starting',
          ...datedWork(recordedAt),
          ...(Number.isFinite(run.scheduledFor) &&
            run.scheduledFor > 0 && { scheduledFor: run.scheduledFor })
        })
      }
    }
  }
  return result.map((item) => {
    const automation = automationByWork.get(item.key)
    return automation ? { ...item, automation } : item
  })
}

export async function readSupplierWorkDetail(
  service: Observations,
  store: CollectionHistory | null,
  supplierId: PegolottiLiveSupplierId
): Promise<PegolottiSupplierWorkDetail | null> {
  if (!service.liveSupplierIds().includes(supplierId)) {
    return null
  }
  const definitions = supplierDefinitions(store, [supplierId])
  const schedules: PegolottiSupplierWorkDetail['schedules'][number][] = []
  for (const { definition, kind } of definitions) {
    if (schedules.some((row) => row.kind === kind)) {
      continue
    }
    schedules.push({
      automationId: definition.id,
      kind,
      enabled: definition.enabled,
      nextRunAt:
        definition.enabled && Number.isFinite(definition.nextRunAt) && definition.nextRunAt > 0
          ? definition.nextRunAt
          : null
    })
  }
  const catalogue = await service.commerce.state(supplierId)
  return {
    supplierId,
    catalogue: {
      status: catalogue.status,
      runId: catalogue.runId,
      updatedAt: catalogue.updatedAt,
      count: catalogue.count,
      batches: catalogue.batches,
      inspectedCount: catalogue.inspectedCount,
      expectedCount: catalogue.expectedCount,
      progressUnit: catalogue.progressUnit,
      importedCount: catalogue.importedCount,
      categoryCount: catalogue.categoryCount,
      missingCount: catalogue.missingCount,
      partialReason: catalogue.partialReason,
      failureReason: catalogue.failureReason,
      retryAt: catalogue.retryAt,
      error: catalogue.error
    },
    promotionCheck:
      catalogue.promotionCheck ??
      (await service.commerce.promotions?.observations.latest(supplierId)) ??
      null,
    schedules,
    work: await projectSupplierActivity(service, [supplierId], store, definitions)
  }
}

const localRunKey = (supplierId: PegolottiLiveSupplierId, id: string): string =>
  `${supplierId}:${id}`

function datedWork(observedAt: number): Pick<PegolottiSupplierWork, 'observedAt'> {
  return Number.isFinite(observedAt) && observedAt > 0 ? { observedAt } : {}
}

function workKey(
  supplierId: PegolottiLiveSupplierId,
  kind: PegolottiSupplierWork['kind'],
  id?: string
) {
  return id ? `${supplierId}:${kind}:${id}` : `${supplierId}:${kind}`
}

async function localWork(
  service: Observations,
  supplierId: PegolottiLiveSupplierId,
  localRuns: Set<string>
): Promise<PegolottiSupplierWork[]> {
  const supplier = { supplierId, supplierName: service.supplierName(supplierId) }
  const work: PegolottiSupplierWork[] = []
  const active = service.activeSupplierCollection(supplierId)
  if (active && active.kind !== 'metro-backfill') {
    localRuns.add(localRunKey(supplierId, active.id))
    work.push({
      ...supplier,
      key: workKey(supplierId, active.kind, active.id),
      kind: active.kind,
      phase: 'running',
      ...datedWork(active.startedAt)
    })
  }
  const promotion = service.commerce.promotions?.activeRun(supplierId)
  if (promotion) {
    localRuns.add(localRunKey(supplierId, promotion))
    work.push({
      ...supplier,
      key: workKey(supplierId, 'promotions', promotion),
      kind: 'promotions',
      phase: 'running',
      ...datedWork(service.commerce.promotions?.activeRunStartedAt?.(supplierId) ?? Number.NaN)
    })
  } else {
    const check = await service.commerce.promotions?.observations?.latest(supplierId)
    if (check) {
      if (check.runId) {
        localRuns.add(localRunKey(supplierId, check.runId))
      }
      work.push({
        ...supplier,
        key: workKey(supplierId, 'promotions', check.runId),
        kind: 'promotions',
        phase: check.status === 'done' ? 'complete' : 'unavailable',
        ...datedWork(Date.parse(check.checkedAt)),
        promotionCheck: check
      })
    }
  }
  const catalogue = await service.commerce.catalogueImportActivity(supplierId)
  if (catalogue.status === 'running' || catalogue.status === 'paused') {
    work.push({
      ...supplier,
      key: workKey(supplierId, 'catalogue'),
      kind: 'catalogue',
      phase: catalogue.status,
      ...datedWork(Date.parse(catalogue.updatedAt ?? '')),
      progress: {
        count: catalogue.inspectedCount,
        total: catalogue.expectedCount,
        unit: 'reference'
      }
    })
  }
  const metro = supplierId === 'metro' && service.metroInvoiceBackfill.read()
  if (metro && metro.status !== 'cancelled') {
    const next =
      metro.nextRunAt && Date.parse(metro.nextRunAt) > Date.now() ? metro.nextRunAt : undefined
    const phase =
      metro.status === 'running'
        ? next && active?.kind !== 'metro-backfill'
          ? 'waiting'
          : 'running'
        : metro.status === 'blocked'
          ? 'paused'
          : metro.status
    work.push({
      ...supplier,
      key: workKey(supplierId, 'metro-backfill', metro.jobId),
      kind: 'metro-backfill',
      phase,
      ...datedWork(Date.parse(metro.updatedAt ?? metro.finishedAt ?? metro.startedAt)),
      ...(metro.saved !== null && {
        progress: { count: metro.saved, total: metro.expected, unit: 'pdf' }
      }),
      ...(phase === 'waiting' && next && { nextRunAt: next })
    })
  }
  return work
}
