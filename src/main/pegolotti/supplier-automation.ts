import { createHash } from 'node:crypto'
import type { Automation } from '../../shared/automations/automation-definition'
import { MAX_AUTOMATION_RUNS_PER_AUTOMATION } from '../../shared/automations/history/automation-run-retention'
import { buildAutomationRrule } from '../../shared/automations/scheduling/automation-schedule-occurrences'
import { describeAutomationSchedule } from '../../shared/automations/scheduling/automation-schedules'
import {
  isFinalAutomationRunStatus,
  type AutomationDispatchResult,
  type AutomationRun
} from '../../shared/automations/history/automation-run'
import {
  isPegolottiAutomatedSupplierId,
  pegolottiSupplierName,
  type PegolottiSupplierId,
  type PegolottiAutomatedSupplierId,
  type PegolottiSupplierRun
} from '../../shared/pegolotti'
import type { Store } from '../persistence/loading-store/store'
import { getAutomationRunOperations } from '../persistence/loading-store/automation-state/automation-persistence'
import { importAutomationRunHistory } from '../persistence/scheduling-automations/automation-history-import'
import type { PegolottiService } from './index'
import { SupplierLoginRequired } from './supplier-adapter'

type RunResult = Omit<AutomationDispatchResult, 'runId'>

export function supplierCollectionMinute(supplierId: PegolottiAutomatedSupplierId): number {
  return createHash('sha256').update(supplierId).digest().readUInt16LE(0) % 60
}

export function readSupplierAutomation(
  store: Pick<Store, 'listAutomations'>,
  supplierId: PegolottiAutomatedSupplierId,
  scope?: 'promotions'
): Automation | undefined {
  return store
    .listAutomations()
    .find(
      (row) =>
        row.action?.kind === 'supplier-collection' &&
        row.action.supplierId === supplierId &&
        row.action.scope === scope
    )
}

export async function bindNativeSupplierSchedules(
  service: PegolottiService,
  store: Store
): Promise<void> {
  for (const id of service.liveSupplierIds()) {
    if (!service.hasMigratedSupplierScheduler(id) && !readSupplierAutomation(store, id)) {
      continue
    }
    await service.useNativeSupplierScheduling(id, () => {
      const current = readSupplierAutomation(store, id)
      return {
        monitoring: current?.enabled ?? false,
        nextRunAt:
          current?.enabled && Number.isFinite(current.nextRunAt) && current.nextRunAt > 0
            ? new Date(current.nextRunAt).toISOString()
            : null
      }
    })
  }
}

export async function provisionConnectedSupplierAutomation(
  store: Store,
  service: PegolottiService,
  supplierId: PegolottiSupplierId
): Promise<boolean> {
  if (
    !store.isPegolottiDesktopProfile() ||
    !isPegolottiAutomatedSupplierId(supplierId) ||
    !service.supportsSupplierCollection(supplierId) ||
    service.hasMigratedSupplierScheduler(supplierId)
  ) {
    return false
  }
  await migrateSupplierAutomation(store, service, supplierId, true)
  await bindNativeSupplierSchedules(service, store)
  return true
}

function collectionResult(
  supplierId: PegolottiAutomatedSupplierId,
  run: PegolottiSupplierRun | null,
  missing: 'interrupted' | 'busy'
): RunResult {
  if (!run && missing === 'busy') {
    return {
      status: 'skipped_unavailable',
      error: `Une autre collecte ${pegolottiSupplierName(supplierId)} est déjà en cours.`
    }
  }
  const status = !run || run.status === 'running' ? 'interrupted' : run.status
  const finish = run?.finishedAt ? Date.parse(run.finishedAt) : Number.NaN
  const finishedAt = Number.isFinite(finish) ? finish : null
  const completed = status === 'done' || status === 'partial'
  const outputSnapshot =
    completed && run?.message && finishedAt !== null
      ? {
          format: 'plain_text' as const,
          content: run.message,
          capturedAt: finishedAt,
          truncated: false
        }
      : null
  return {
    status: completed
      ? 'completed'
      : status === 'needs_login'
        ? 'skipped_needs_interactive_auth'
        : 'dispatch_failed',
    supplierCollection: {
      supplierId,
      priceCount: run?.priceCount ?? null,
      priceChanges: run?.priceChanges ?? null,
      invoiceCount: run?.invoiceCount ?? null,
      finishedAt,
      status
    },
    outputSnapshot,
    error: completed
      ? null
      : (run?.message ??
        `La dernière synchronisation ${pegolottiSupplierName(supplierId)} a été interrompue.`)
  }
}

export async function dispatchSupplierCollection(
  service: PegolottiService,
  supplierId: PegolottiAutomatedSupplierId,
  run: AutomationRun
): Promise<RunResult> {
  if (run.trigger === 'event') {
    return { status: 'skipped_unavailable', error: 'Ce déclencheur fournisseur est indisponible.' }
  }
  if (!service.supportsSupplierCollection(supplierId)) {
    return {
      status: 'skipped_unavailable',
      error: 'Le connecteur ne fournit pas de suivi automatique.'
    }
  }
  try {
    const receipt = await service.runSupplierCollection(supplierId, run.id, run.trigger)
    return collectionResult(supplierId, receipt, 'busy')
  } catch (error) {
    if (!(error instanceof SupplierLoginRequired)) {
      throw error
    }
    return {
      status: 'skipped_needs_interactive_auth',
      error: error.message,
      supplierCollection: {
        supplierId,
        status: 'needs_login',
        finishedAt: null,
        priceCount: null,
        priceChanges: null,
        invoiceCount: null
      }
    }
  }
}

export async function recoverSupplierCollection(
  service: PegolottiService,
  supplierId: PegolottiAutomatedSupplierId,
  runId: string
): Promise<RunResult> {
  return collectionResult(
    supplierId,
    await service.readSupplierRun(supplierId, runId),
    'interrupted'
  )
}

function historicalRun(
  automation: Automation,
  supplierId: PegolottiAutomatedSupplierId,
  source: PegolottiSupplierRun,
  index: number
): AutomationRun {
  const startedAt = Date.parse(source.startedAt)
  const result = collectionResult(supplierId, source, 'interrupted')
  return {
    id: source.id,
    automationId: automation.id,
    title: `${automation.name} · ${index + 1}`,
    runNumber: index + 1,
    scheduledFor: startedAt,
    createdAt: startedAt,
    startedAt,
    dispatchedAt: null,
    // Automation history has no restart trigger; a restart is automatic, never the owner's.
    trigger: source.trigger === 'startup' ? 'scheduled' : source.trigger,
    sessionKind: 'terminal',
    workspaceId: null,
    chatSessionId: null,
    terminalSessionId: null,
    terminalPaneKey: null,
    terminalPtyId: null,
    outputSnapshot: result.outputSnapshot ?? null,
    usage: null,
    precheckResult: null,
    error: result.error ?? null,
    status: result.status,
    supplierCollection: result.supplierCollection
  }
}

export async function migrateSupplierAutomation(
  store: Store,
  service: PegolottiService,
  supplierId: PegolottiAutomatedSupplierId,
  provisionNewAccount = false
): Promise<void> {
  if (!service.supportsSupplierCollection(supplierId)) {
    return
  }
  await service.recoverInterruptedCollections()
  let automation = readSupplierAutomation(store, supplierId)
  const migrated = service.hasMigratedSupplierScheduler(supplierId)
  if (migrated && !automation) {
    return
  }
  const cadenceMigrated = migrated && (await service.hasMigratedSupplierScheduleCadence(supplierId))
  if (!automation) {
    const legacy = await service.readSupplierAutomation(supplierId)
    const unconfigured = !legacy.supplier.monitoring && legacy.runs.length === 0
    if (unconfigured && !provisionNewAccount) {
      return
    }
    automation = createSupplierAutomation(
      store,
      supplierId,
      unconfigured || legacy.supplier.monitoring,
      legacy.supplier.name
    )
  } else if (!cadenceMigrated && describeAutomationSchedule(automation.rrule).kind !== 'daily') {
    automation = store.updateAutomation(automation.id, dailyCollectionSchedule(supplierId))
  }
  const persisted = store.listAutomationRuns(automation.id)
  if (!migrated) {
    const legacyRuns = await service.readSupplierRunHistory(
      supplierId,
      MAX_AUTOMATION_RUNS_PER_AUTOMATION
    )
    const cutoff = automation.createdAt
    importAutomationRunHistory(
      getAutomationRunOperations(store),
      legacyRuns
        .filter(({ startedAt }) => {
          const started = Date.parse(startedAt)
          return Number.isFinite(started) && started <= cutoff
        })
        .toReversed()
        .map((run, index) => historicalRun(automation, supplierId, run, index))
    )
  }
  for (const run of persisted) {
    if (!isFinalAutomationRunStatus(run.status)) {
      const result = await recoverSupplierCollection(service, supplierId, run.id)
      store.updateAutomationRun({ runId: run.id, ...result })
    }
  }
  await store.flushPendingOrThrowAsync({ drainToStableGeneration: false })
  if (!cadenceMigrated) {
    await service.markSupplierSchedulerMigrated(supplierId)
  }
}

function dailyCollectionSchedule(supplierId: PegolottiAutomatedSupplierId) {
  return {
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    timezoneExplicit: true,
    rrule: buildAutomationRrule({
      preset: 'daily',
      hour: 8,
      minute: supplierCollectionMinute(supplierId)
    }),
    dtstart: Date.now()
  }
}

export function createSupplierAutomation(
  store: Store,
  supplierId: PegolottiAutomatedSupplierId,
  enabled: boolean,
  name = pegolottiSupplierName(supplierId)
): Automation {
  return store.createAutomation({
    creationKey: `pegolotti:supplier-collection:${supplierId}:v1`,
    action: { kind: 'supplier-collection', supplierId },
    name: `Suivi ${name}`,
    prompt: '',
    // The shared storage shape requires an agent value for compatibility.
    agentId: 'codex',
    projectId: '',
    workspaceMode: 'existing',
    ...dailyCollectionSchedule(supplierId),
    enabled
  })
}
