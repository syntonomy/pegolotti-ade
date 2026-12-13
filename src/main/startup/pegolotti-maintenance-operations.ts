import { withPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import { pegolottiMaintenanceDeliveryProof } from './pegolotti-maintenance-delivery-proof'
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
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import {
  pegolottiConnectorStoreForProfile,
  readPegolottiConnectorActivation,
  refreshPegolottiConnectorActivation
} from './pegolotti-connector-activation'
import { publishPegolottiLogs } from './pegolotti-incident-dispatch'
import { pegolottiConnectorIncidentContext } from './pegolotti-connector-incident-context'

export async function pegolottiMaintenanceContext(
  runtime: OrcaRuntimeService,
  profileId: string,
  logs: PegolottiLogStore,
  id: unknown,
  isOriginCurrent: () => boolean = () => true
) {
  const profile = state.activeOrcaProfile
  const revision = logs.coordinatorRevision
  const hasOrigin = () =>
    state.runtime === runtime &&
    profile?.profile.id === profileId &&
    state.activeOrcaProfile === profile &&
    isOriginCurrent()
  const isCurrent = () => hasOrigin() && logs.coordinatorRevision === revision
  const assertCurrent = () => {
    if (!isCurrent()) {
      throw new Error('Le profil ou la coordination de l’incident a changé.')
    }
  }
  assertCurrent()
  const [incident, { coordinator }] = await Promise.all([
    logs.get(z.uuid().parse(id)),
    logs.maintenance()
  ])
  assertCurrent()
  if (incident?.category !== 'incident') {
    throw new Error('L’incident ou la coordination de maintenance est indisponible.')
  }
  const business = await pegolottiConnectorIncidentContext(
    runtime,
    profileId,
    logs,
    incident,
    hasOrigin
  )
  if (business) {
    return { ...business, delivery: pegolottiMaintenanceDeliveryProof(logs, business.isCurrent) }
  }
  if (!coordinator) {
    throw new Error('L’incident ou la coordination de maintenance est indisponible.')
  }
  const delivery = pegolottiMaintenanceDeliveryProof(logs, isCurrent)
  return {
    incident,
    coordinator,
    profileId,
    logs,
    runtime,
    isCurrent: delivery.isCurrent,
    assertCurrent: delivery.assertCurrent,
    delivery,
    business: false as const
  }
}

export type MaintenanceContext = Omit<
  Awaited<ReturnType<typeof pegolottiMaintenanceContext>>,
  'business'
> & { business?: boolean }

export async function openPegolottiMaintenanceTask({
  runtime,
  coordinator,
  incident,
  profileId,
  assertCurrent,
  isCurrent,
  business
}: MaintenanceContext) {
  return withPegolottiDatabaseAuthority(assertCurrent, async () => {
    if (business) {
      const repair = await requestPegolottiConnectorRepair(
        runtime,
        coordinator,
        incident,
        isCurrent,
        pegolottiConnectorStoreForProfile(profileId),
        { userRequested: true }
      )
      assertCurrent()
      if (!repair || !('task' in repair)) {
        throw new Error('La réparation native du connecteur est indisponible.')
      }
      refreshPegolottiConnectorActivation()
      publishPegolottiLogs(profileId)
      return repair.task
    }
    const task =
      readPegolottiConnectorRepairTask(runtime, coordinator, incident) ??
      (await openPegolottiIncidentTask(runtime, coordinator, incident, assertCurrent))
    assertCurrent()
    publishPegolottiLogs(profileId)
    return task
  })
}

export async function runPegolottiMaintenanceTask({
  runtime,
  coordinator,
  incident,
  profileId,
  isCurrent,
  assertCurrent,
  business
}: MaintenanceContext) {
  return withPegolottiDatabaseAuthority(assertCurrent, async () => {
    try {
      const repair = await requestPegolottiConnectorRepair(
        runtime,
        coordinator,
        incident,
        isCurrent,
        pegolottiConnectorStoreForProfile(profileId),
        { userRequested: true }
      )
      assertCurrent()
      if (repair && 'task' in repair) {
        refreshPegolottiConnectorActivation()
        return repair.task
      }
      if (business) {
        throw new Error('La réparation native du connecteur est indisponible.')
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
  })
}

export async function inspectPegolottiMaintenanceTask(
  {
    runtime,
    coordinator,
    incident,
    profileId,
    isCurrent,
    assertCurrent,
    delivery
  }: MaintenanceContext,
  validator: PegolottiCandidateValidation
) {
  return withPegolottiDatabaseAuthority(assertCurrent, async () => {
    const repair = readPegolottiConnectorRepairTask(runtime, coordinator, incident)
    if (repair) {
      const result =
        (await readPegolottiConnectorActivation(repair.taskId)) ??
        (await validator.inspectConnector(runtime, coordinator, repair.taskId))
      return isCurrent() ? result : ({ status: 'blocked', reason: 'source-changed' } as const)
    }
    const result = await inspectPegolottiMaintenanceIncident({
      runtime,
      coordinator,
      profileId,
      incident,
      validator,
      journal: delivery.journal,
      isCurrent
    })
    if (result.status === 'desktop-source-reviewed' && isCurrent()) {
      publishPegolottiLogs(profileId)
    }
    return result
  })
}
