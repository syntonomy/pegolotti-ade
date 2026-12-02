import {
  readPegolottiConnectorRepairTask,
  requestPegolottiConnectorRepair
} from '../pegolotti/connector-onboarding'
import { preparePegolottiConnectorCoordinator } from '../pegolotti/connector-authoring-coordinator'
import { readPegolottiConnectorCoordinator } from '../pegolotti/connector-authoring-registration'
import {
  isConnectorDocumentDiagnosis,
  repairableConnectorIncident
} from '../pegolotti/connector-repair-task'
import {
  openPegolottiIncidentTask,
  readPegolottiIncidentTask
} from '../pegolotti/incident-orchestration'
import type { PegolottiLogStore } from '../pegolotti/pegolotti-logs'
import { mainProcessState as state } from './main-process-state'
import {
  pegolottiConnectorDirectoryForProfile,
  pegolottiConnectorStoreForProfile,
  refreshPegolottiConnectorActivation
} from './pegolotti-connector-activation'
import { getPegolottiServiceForProfile } from './pegolotti-ipc'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

const draining = new Map<string, { retry: boolean }>()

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
  let authoring = readPegolottiConnectorCoordinator(directory)
  let prepared: Awaited<ReturnType<typeof preparePegolottiConnectorCoordinator>> | undefined
  for (const log of logs.connectorDocumentIncidents()) {
    if (!isCurrent()) {
      return
    }
    if (!repairableConnectorIncident(log)) {
      continue
    }
    const active = store.activeDelivery(log.supplierId)
    if (
      active?.manifest.version !== 4 ||
      !isConnectorDocumentDiagnosis(active.dispatchId, log.operation)
    ) {
      continue
    }
    const prior =
      authoring && readPegolottiConnectorRepairTask(runtime, authoring, log, active.dispatchId)
    if (prior && !['ready', 'pending'].includes(prior.status)) {
      continue
    }
    if (!getPegolottiServiceForProfile(profileId).hasConnectedSupplierAccount(log.supplierId)) {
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
    const sameRevision = () =>
      isCurrent() && store.activeDelivery(log.supplierId)?.dispatchId === active.dispatchId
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
      const settings = logs.maintenance()
      if (!isActiveProfile() || !settings.coordinator || !settings.automaticSince) {
        return
      }
      const coordinator = settings.coordinator
      const store = pegolottiConnectorStoreForProfile(profileId)
      const isCurrent = (): boolean => {
        if (state.activeOrcaProfile?.profile.id !== profileId || state.runtime !== runtime) {
          return false
        }
        const current = logs.maintenance()
        return (
          current.automaticSince === settings.automaticSince &&
          current.coordinator?.runId === coordinator.runId &&
          current.coordinator.workspaceId === coordinator.workspaceId &&
          current.coordinator.sessionId === coordinator.sessionId
        )
      }
      for (const log of logs.automaticIncidents(settings.automaticSince)) {
        if (!isCurrent()) {
          return
        }
        if (log.supplierId && repairableConnectorIncident(log)) {
          const active = store.activeDelivery(log.supplierId)
          if (
            active?.manifest.version === 4 &&
            isConnectorDocumentDiagnosis(active.dispatchId, log.operation)
          ) {
            continue
          }
        }
        const prior = readPegolottiConnectorRepairTask(runtime, coordinator, log)
        if (prior && prior.status !== 'ready' && prior.status !== 'pending') {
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
