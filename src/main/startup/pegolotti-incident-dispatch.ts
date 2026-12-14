import {
  connectorStorageRevision,
  readPegolottiConnectorCoordinator
} from '../pegolotti/database-worker/connector-storage-client'
import {
  readPegolottiConnectorRepairTask,
  readPegolottiConnectorTaskRequest,
  requestPegolottiConnectorRepair
} from '../pegolotti/connector-onboarding'
import { preparePegolottiConnectorCoordinator } from '../pegolotti/connector-authoring-coordinator'
import {
  isConnectorDocumentDiagnosis,
  repairableConnectorIncident
} from '../pegolotti/connector-repair-task'
import { connectorRepairRecurred } from '../pegolotti/connector-repair-episode'
import {
  connectorDiagnosisConcluded,
  connectorSupplierRepairs
} from '../pegolotti/connector-supplier-repairs'
import {
  openPegolottiIncidentTask,
  readPegolottiIncidentTask,
  type PegolottiIncidentTaskReference
} from '../pegolotti/incident-orchestration'
import type { PegolottiLog } from '../../shared/pegolotti-logs'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import { mainProcessState as state } from './main-process-state'
import {
  pegolottiConnectorDirectoryForProfile,
  pegolottiConnectorStoreForProfile,
  refreshPegolottiConnectorActivation
} from './pegolotti-connector-activation'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { pegolottiConnectorIncidentContext } from './pegolotti-connector-incident-context'
import {
  catchUpConnectorDeliveryTerms,
  connectorInformationalPageReader
} from '../pegolotti/connector-delivery-terms-catch-up'

const draining = new Map<string, { retry: boolean }>()
// Incidents logged just before a restart must still be resumed; prior repair tasks dedupe replays.
const BUSINESS_INCIDENT_WINDOW_MS = 48 * 60 * 60 * 1000

/** Only a repair still to start, or a finished one whose replacement broke again, goes on. */
async function connectorRepairSettled(
  runtime: OrcaRuntimeService,
  prior: PegolottiIncidentTaskReference | null,
  log: PegolottiLog,
  profileId: string
): Promise<boolean> {
  if (!prior || prior.status === 'ready' || prior.status === 'pending') {
    return false
  }
  const active = log.supplierId
    ? await pegolottiConnectorStoreForProfile(profileId).activeDelivery(log.supplierId)
    : null
  return !connectorRepairRecurred(
    runtime.getOrchestrationDb().getTask(prior.taskId),
    readPegolottiConnectorTaskRequest(runtime, prior.taskId)?.repair,
    active,
    log.lastAt
  )
}

async function resumeBusinessConnectorIncidents(
  profileId: string,
  logs: PegolottiLogStore,
  runtime: OrcaRuntimeService,
  isCurrent: () => boolean
) {
  for (const log of await logs.automaticIncidents(
    new Date(Date.now() - BUSINESS_INCIDENT_WINDOW_MS).toISOString()
  )) {
    if (!isCurrent()) {
      return
    }
    if (!repairableConnectorIncident(log)) {
      continue
    }
    try {
      const context = await pegolottiConnectorIncidentContext(
        runtime,
        profileId,
        logs,
        log,
        isCurrent,
        false
      )
      if (!context) {
        continue
      }
      const prior = readPegolottiConnectorRepairTask(runtime, context.coordinator, log)
      if (prior?.status === 'failed') {
        const { resumeConnectorWorkflowRecovery } =
          await import('./pegolotti-connector-workflow-recovery')
        await resumeConnectorWorkflowRecovery(
          runtime,
          profileId,
          logs,
          context.coordinator,
          prior.taskId,
          context.assertCurrent
        )
        continue
      }
      if (await connectorRepairSettled(runtime, prior, log, profileId)) {
        continue
      }
      const repair = await requestPegolottiConnectorRepair(
        runtime,
        context.coordinator,
        log,
        context.isCurrent,
        pegolottiConnectorStoreForProfile(profileId)
      )
      if (repair && context.isCurrent()) {
        refreshPegolottiConnectorActivation()
        publishPegolottiLogs(profileId)
      }
    } catch {
      if (!isCurrent()) {
        return
      }
    }
  }
}

export function publishPegolottiLogs(profileId: string): void {
  const window = state.mainWindow
  if (
    window &&
    !window.isDestroyed() &&
    !window.webContents.isDestroyed() &&
    state.activeOrcaProfile?.profile.id === profileId
  ) {
    try {
      window.webContents.send('pegolotti:logsChanged')
    } catch {
      // The journal remains durable while the renderer is restarting.
    }
  }
}

async function resumeConnectorDocumentDiagnoses(
  profileId: string,
  logs: PegolottiLogStore,
  runtime: OrcaRuntimeService,
  isCurrent: () => boolean
): Promise<void> {
  const directory = pegolottiConnectorDirectoryForProfile(profileId)
  const store = pegolottiConnectorStoreForProfile(profileId)
  const assertCurrent = () => {
    if (!isCurrent()) {
      throw new Error('Le profil a changé pendant le diagnostic.')
    }
  }
  let authoring = await readPegolottiConnectorCoordinator(directory)
  let prepared: Awaited<ReturnType<typeof preparePegolottiConnectorCoordinator>> | undefined
  for (const log of await logs.connectorDocumentIncidents()) {
    if (!isCurrent()) {
      return
    }
    if (!repairableConnectorIncident(log)) {
      continue
    }
    const active = await store.activeDelivery(log.supplierId)
    if (
      active?.manifest.version !== 4 ||
      !isConnectorDocumentDiagnosis(active.dispatchId, log.operation)
    ) {
      continue
    }
    const prior =
      authoring && readPegolottiConnectorRepairTask(runtime, authoring, log, active.dispatchId)
    if (
      (prior && !['ready', 'pending'].includes(prior.status)) ||
      (!prior &&
        connectorDiagnosisConcluded(connectorSupplierRepairs(runtime, log.supplierId), log))
    ) {
      continue
    }
    if (
      !(await getPegolottiServiceForProfile(profileId).hasConnectedSupplierAccount(log.supplierId))
    ) {
      continue
    }
    assertCurrent()
    prepared ??= await preparePegolottiConnectorCoordinator(
      runtime,
      profileId,
      directory,
      assertCurrent
    )
    authoring = prepared
    const revision = connectorStorageRevision(directory)
    if (
      (await store.activeDelivery(log.supplierId))?.dispatchId !== active.dispatchId ||
      revision !== connectorStorageRevision(directory)
    ) {
      continue
    }
    const sameRevision = () => isCurrent() && connectorStorageRevision(directory) === revision
    const result = await requestPegolottiConnectorRepair(
      runtime,
      prepared,
      log,
      sameRevision,
      store
    )
    if (result) {
      publishPegolottiLogs(profileId)
    }
  }
}

export function resumePegolottiIncidentTasks(profileId: string, logs: PegolottiLogStore): void {
  const pending = draining.get(profileId)
  if (pending) {
    pending.retry = true
    return
  }
  const cycle = { retry: false }
  draining.set(profileId, cycle)
  void Promise.resolve()
    .then(async () => {
      const runtime = state.runtime
      if (!runtime || state.activeOrcaProfile?.profile.id !== profileId) {
        return
      }
      const isActiveProfile = () =>
        state.runtime === runtime && state.activeOrcaProfile?.profile.id === profileId
      await resumeConnectorDocumentDiagnoses(profileId, logs, runtime, isActiveProfile)
      await resumeBusinessConnectorIncidents(profileId, logs, runtime, isActiveProfile)
      const coordinatorRevision = logs.coordinatorRevision
      const settings = await logs.maintenance()
      if (!isActiveProfile() || !settings.coordinator || !settings.automaticSince) {
        return
      }
      const coordinator = settings.coordinator
      const store = pegolottiConnectorStoreForProfile(profileId)
      const isCurrent = (): boolean => {
        if (state.activeOrcaProfile?.profile.id !== profileId || state.runtime !== runtime) {
          return false
        }
        return logs.coordinatorRevision === coordinatorRevision
      }
      for (const log of await logs.automaticIncidents(settings.automaticSince)) {
        if (!isCurrent()) {
          return
        }
        if (log.supplierId && repairableConnectorIncident(log)) {
          const active = await store.activeDelivery(log.supplierId)
          if (
            active?.manifest.version === 4 &&
            isConnectorDocumentDiagnosis(active.dispatchId, log.operation)
          ) {
            continue
          }
        }
        const prior = readPegolottiConnectorRepairTask(runtime, coordinator, log)
        if (await connectorRepairSettled(runtime, prior, log, profileId)) {
          continue
        }
        const repair = await requestPegolottiConnectorRepair(
          runtime,
          coordinator,
          log,
          isCurrent,
          store
        )
        if (repair) {
          refreshPegolottiConnectorActivation()
          publishPegolottiLogs(profileId)
          continue
        }
        if (!readPegolottiIncidentTask(runtime, log.id)) {
          await openPegolottiIncidentTask(runtime, coordinator, log)
          publishPegolottiLogs(profileId)
        }
      }
      await catchUpConnectorDeliveryTerms({
        runtime,
        coordinator,
        store,
        connected: (id) => getPegolottiServiceForProfile(profileId).hasConnectedSupplierAccount(id),
        readPages: (delivery) => connectorInformationalPageReader(profileId, delivery.manifest),
        build: (await import('electron')).app.getVersion(),
        isCurrent
      })
    })
    .catch(() => {
      console.warn(
        '[pegolotti] La création automatique des tâches reprendra après vérification de la coordination.'
      )
    })
    .finally(() => {
      draining.delete(profileId)
      if (cycle.retry && state.activeOrcaProfile?.profile.id === profileId) {
        resumePegolottiIncidentTasks(profileId, logs)
      }
    })
}
