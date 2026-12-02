import { z } from 'zod'
import {
  readPegolottiConnectorRepairTask,
  requestPegolottiConnectorRepair
} from '../pegolotti/connector-onboarding'
import {
  openPegolottiIncidentTask,
  startPegolottiMaintenanceWorker
} from '../pegolotti/incident-orchestration'
import type { PegolottiCandidateValidation } from '../pegolotti/maintenance-candidate-validation'
import { inspectPegolottiMaintenanceIncident } from '../pegolotti/maintenance-incident-inspection'
import { samePegolottiCoordinator } from '../pegolotti/orchestrated-work'
import type { PegolottiLogStore } from '../pegolotti/pegolotti-logs'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import {
  pegolottiConnectorStoreForProfile,
  readPegolottiConnectorActivation,
  refreshPegolottiConnectorActivation
} from './pegolotti-connector-activation'
import { publishPegolottiLogs } from './pegolotti-incident-dispatch'

export function pegolottiMaintenanceContext(
  runtime: OrcaRuntimeService,
  profileId: string,
  logs: PegolottiLogStore,
  id: unknown,
  isOriginCurrent: () => boolean = () => true
) {
  const incident = logs.get(z.uuid().parse(id))
  const { coordinator } = logs.maintenance()
  if (incident?.category !== 'incident' || !coordinator) {
    throw new Error('L’incident ou la coordination de maintenance est indisponible.')
  }
  const isCurrent = () =>
    state.runtime === runtime &&
    state.activeOrcaProfile?.profile.id === profileId &&
    isOriginCurrent() &&
    samePegolottiCoordinator(coordinator, logs.maintenance().coordinator)
  const assertCurrent = () => {
    if (!isCurrent()) {
      throw new Error('Le profil ou la coordination de l’incident a changé.')
    }
  }
  assertCurrent()
  return { incident, coordinator, profileId, logs, runtime, isCurrent, assertCurrent }
}

type MaintenanceContext = ReturnType<typeof pegolottiMaintenanceContext>

export async function openPegolottiMaintenanceTask({
  runtime,
  coordinator,
  incident,
  profileId,
  assertCurrent
}: MaintenanceContext) {
  const task =
    readPegolottiConnectorRepairTask(runtime, coordinator, incident) ??
    (await openPegolottiIncidentTask(runtime, coordinator, incident, assertCurrent))
  assertCurrent()
  publishPegolottiLogs(profileId)
  return task
}

export async function runPegolottiMaintenanceTask({
  runtime,
  coordinator,
  incident,
  profileId,
  isCurrent,
  assertCurrent
}: MaintenanceContext) {
  try {
    const repair = await requestPegolottiConnectorRepair(
      runtime,
      coordinator,
      incident,
      isCurrent,
      pegolottiConnectorStoreForProfile(profileId)
    )
    assertCurrent()
    if (repair && 'task' in repair) {
      refreshPegolottiConnectorActivation()
      return repair.task
    }
    const task = await openPegolottiIncidentTask(runtime, coordinator, incident, assertCurrent)
    const result = await startPegolottiMaintenanceWorker(
      runtime,
      coordinator,
      task,
      incident.build,
      assertCurrent
    )
    assertCurrent()
    return result
  } finally {
    if (isCurrent()) {
      publishPegolottiLogs(profileId)
    }
  }
}

export async function inspectPegolottiMaintenanceTask(
  { runtime, coordinator, incident, logs, profileId, isCurrent }: MaintenanceContext,
  validator: PegolottiCandidateValidation
) {
  const repair = readPegolottiConnectorRepairTask(runtime, coordinator, incident)
  if (repair) {
    const result =
      readPegolottiConnectorActivation(repair.taskId) ??
      (await validator.inspectConnector(runtime, coordinator, repair.taskId))
    return isCurrent() ? result : ({ status: 'blocked', reason: 'source-changed' } as const)
  }
  const result = await inspectPegolottiMaintenanceIncident({
    runtime,
    coordinator,
    profileId,
    incident,
    validator,
    journal: logs.maintenanceDelivery,
    isCurrent
  })
  if (result.status === 'desktop-source-reviewed' && isCurrent()) {
    publishPegolottiLogs(profileId)
  }
  return result
}
