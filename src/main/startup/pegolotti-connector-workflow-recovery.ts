import { app } from 'electron'
import { readPegolottiConnectorSharingRequirement } from '../pegolotti/connector-ai-sharing'
import { readPegolottiConnectorTaskRequest } from '../pegolotti/connector-onboarding'
import {
  connectorPortalClosedByOwner,
  connectorPortalSessionUnverified,
  readConnectorPortalStatus
} from '../pegolotti/connector-portal-onboarding'
import {
  followConnectorWorkflowRecovery,
  latestConnectorWorkflowRequests
} from '../pegolotti/connector-workflow-recovery'
import { recoverConnectorWorkflowTask } from '../pegolotti/connector-workflow-recovery-task'
import { observeConnectorRecoveryWorker } from '../pegolotti/connector-workflow-recovery-worker'
import type { PegolottiMaintenanceCoordinator } from '../pegolotti/maintenance-coordinator'
import { startPegolottiMaintenanceWorker } from '../pegolotti/incident-orchestration'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import {
  pegolottiConnectorDirectoryForProfile,
  pegolottiConnectorStoreForProfile,
  readPegolottiConnectorCoordinators
} from './pegolotti-connector-activation'
import { openPegolottiConnectorPortal } from './pegolotti-connector-request-ipc'
import { publishPegolottiLogs } from './pegolotti-incident-dispatch'
import { runtimeBotOwnerNotice } from '../bots/bot-could-not-finish'
import {
  pegolottiConnectorBlocking,
  pegolottiConnectorStopCode
} from './pegolotti-blocking-notices'
import { publishPegolottiBlocking } from './pegolotti-blocking-publication'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import type { ConnectorWorkflowRecoveryOutcome } from '../pegolotti/connector-workflow-recovery-contract'
import { reviewCurrentConnectorPostImport } from './pegolotti-connector-post-import-review'
import { resumeInterruptedConnectorCoordinator } from '../pegolotti/connector-workflow-coordinator-recovery'
import { readPegolottiCoordinatorSnapshot } from './pegolotti-connector-coordinator-snapshot'
import { readPegolottiAgentQuotaHold } from './pegolotti-agent-quota-hold'
import { connectorRepairTriggerResolved } from './pegolotti-connector-repair-resolution'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'

const buildCommit =
  typeof ORCA_BUILD_COMMIT === 'string' && /^[a-f0-9]{12,64}$/i.test(ORCA_BUILD_COMMIT)
    ? ORCA_BUILD_COMMIT.toLowerCase()
    : undefined

function recoveryPorts(
  runtime: OrcaRuntimeService,
  profileId: string,
  logs: PegolottiLogStore,
  current: () => boolean
): Parameters<typeof followConnectorWorkflowRecovery>[0] {
  const store = pegolottiConnectorStoreForProfile(profileId)
  const profileStore = state.store
  return {
    runtime,
    profileId,
    store,
    current: () => current() && state.store === profileStore,
    coordinators: () => readPegolottiConnectorCoordinators(profileId, logs),
    readReceipt: (dispatchId) => store.read(dispatchId),
    portalSignedIn: (taskId) =>
      readConnectorPortalStatus(profileId, taskId) === 'connected' &&
      !connectorPortalClosedByOwner(profileId, taskId) &&
      !connectorPortalSessionUnverified(profileId, taskId),
    report: logs.report,
    afterActivatedImport: (supplierId) => reviewCurrentConnectorPostImport(profileId, supplierId),
    async resumeCoordinator(coordinator, dispatchId, assertCurrent) {
      const profile = state.activeOrcaProfile
      if (!profileStore || state.runtime !== runtime || profile?.profile.id !== profileId) {
        return false
      }
      const snapshot = await readPegolottiCoordinatorSnapshot(runtime, profileId, logs)
      assertCurrent()
      if (
        !snapshot?.isCurrent() ||
        !snapshot.coordinators.some(
          (entry) =>
            entry.connectorMode === 'native' &&
            entry.runId === coordinator.runId &&
            entry.sessionId === coordinator.sessionId &&
            entry.workspaceId === coordinator.workspaceId
        )
      ) {
        return false
      }
      const service = getPegolottiServiceForProfile(profileId)
      const dispatch = runtime.getOrchestrationDb().getDispatchContextById(dispatchId)
      const request = dispatch && readPegolottiConnectorTaskRequest(runtime, dispatch.task_id)
      if (!request || request.runId !== coordinator.runId || request.repair?.diagnosis) {
        return false
      }
      const requestKey = JSON.stringify(request)
      const guard = () => {
        assertCurrent()
        if (
          state.activeOrcaProfile !== profile ||
          state.store !== profileStore ||
          getPegolottiServiceForProfile(profileId) !== service ||
          JSON.stringify(readPegolottiConnectorTaskRequest(runtime, dispatch.task_id)) !==
            requestKey ||
          !snapshot.isCurrent()
        ) {
          throw new Error('connector-coordinator-recovery-changed')
        }
      }
      const sharing = await readPegolottiConnectorSharingRequirement(
        runtime,
        profileId,
        pegolottiConnectorDirectoryForProfile(profileId),
        () => profileStore.getSettings(),
        guard,
        coordinator
      )
      if (sharing) {
        return false
      }
      if (request.repair) {
        const repair = request.repair
        const active = await store.activeDelivery(repair.supplierId)
        guard()
        if (
          !active?.verifiedAccountKey ||
          active.dispatchId !== repair.replacesDispatchId ||
          active.manifest.origin !== request.origin ||
          !(await service.hasConnectedSupplierAccount(repair.supplierId, active.verifiedAccountKey))
        ) {
          return false
        }
      }
      guard()
      return resumeInterruptedConnectorCoordinator({
        runtime,
        coordinator,
        dispatchId,
        assertCurrent: guard
      })
    },
    async prepare(taskId, assertCurrent) {
      assertCurrent()
      const request = readPegolottiConnectorTaskRequest(runtime, taskId)
      const coordinators = await readPegolottiConnectorCoordinators(profileId, logs)
      assertCurrent()
      const coordinator = coordinators.find((entry) => entry.runId === request?.runId)
      if (!profileStore || !coordinator) {
        return { state: 'unknown', code: 'connector-owner-unverified' }
      }
      const sharing = await readPegolottiConnectorSharingRequirement(
        runtime,
        profileId,
        pegolottiConnectorDirectoryForProfile(profileId),
        () => profileStore.getSettings(),
        assertCurrent,
        coordinator
      )
      if (sharing) {
        return { state: 'waiting-user', code: 'ai-configuration-required' }
      }
      if (request?.repair) {
        const repair = request.repair
        const revision = store.revision()
        const active = await store.activeDelivery(repair.supplierId)
        assertCurrent()
        if (
          repair.diagnosis ||
          store.revision() !== revision ||
          active?.dispatchId !== repair.replacesDispatchId ||
          active.manifest.origin !== request.origin
        ) {
          return { state: 'unknown', code: 'replacement-stale' }
        }
        try {
          await getPegolottiServiceForProfile(profileId).verifyConnectorPortalAccount(
            repair.supplierId
          )
          assertCurrent()
          return store.revision() === revision
            ? { state: 'ready', authenticated: true }
            : { state: 'unknown', code: 'replacement-stale' }
        } catch {
          assertCurrent()
          return { state: 'waiting-user', code: 'portal-user-action-required' }
        }
      }
      await openPegolottiConnectorPortal(runtime, profileId, () => logs, taskId, 'worker')
      assertCurrent()
      const portal = readConnectorPortalStatus(profileId, taskId)
      if (
        portal === 'awaiting-login' ||
        portal === 'opening' ||
        connectorPortalClosedByOwner(profileId, taskId)
      ) {
        return { state: 'waiting-user', code: 'portal-user-action-required' }
      }
      return {
        state: 'ready',
        authenticated: portal === 'connected' || portal === 'resume-failed'
      }
    },
    repairResolved: (taskId, assertCurrent) =>
      connectorRepairTriggerResolved(runtime, profileId, logs, taskId, assertCurrent),
    async start(coordinator, task, previousDispatchId, assertCurrent) {
      await startPegolottiMaintenanceWorker(
        runtime,
        coordinator,
        task,
        app.getVersion(),
        assertCurrent,
        previousDispatchId
      )
    },
    publish: () => publishPegolottiLogs(profileId),
    ...(buildCommit && { build: buildCommit }),
    async quotaHold(sessionId) {
      const host = getStructuredAgentSessionHost()
      return host ? readPegolottiAgentQuotaHold(host, sessionId) : null
    },
    noticeBlocked: (origin, code, since) =>
      publishPegolottiBlocking(
        runtimeBotOwnerNotice(runtime).notify,
        `${profileId}:connector:${origin}`,
        pegolottiConnectorBlocking(origin, code, since)
      ),
    noticeCleared: async (origin) => {
      const held = (await store.readRecoveryPauses()).flatMap((pause) => {
        const code = pause.origin === origin ? undefined : pegolottiConnectorStopCode(pause.code)
        return code ? [code] : []
      })
      publishPegolottiBlocking(
        runtimeBotOwnerNotice(runtime).notify,
        `${profileId}:connector:${origin}`,
        null,
        {},
        held
      )
    }
  }
}

export function startConnectorWorkflowRecovery(
  runtime: OrcaRuntimeService,
  profileId: string,
  logs: PegolottiLogStore,
  current: () => boolean
) {
  return followConnectorWorkflowRecovery(recoveryPorts(runtime, profileId, logs, current))
}

export async function resumeConnectorWorkflowRecoveryForUser(
  runtime: OrcaRuntimeService,
  profileId: string,
  logs: PegolottiLogStore,
  coordinator: PegolottiMaintenanceCoordinator,
  taskId: string,
  assertCurrent: () => void
) {
  return resumeConnectorWorkflowRecovery(
    runtime,
    profileId,
    logs,
    coordinator,
    taskId,
    assertCurrent,
    true
  )
}

export async function resumeConnectorWorkflowRecovery(
  runtime: OrcaRuntimeService,
  profileId: string,
  logs: PegolottiLogStore,
  coordinator: PegolottiMaintenanceCoordinator,
  taskId: string,
  assertCurrent: () => void,
  manual = false
): Promise<ConnectorWorkflowRecoveryOutcome> {
  const request = readPegolottiConnectorTaskRequest(runtime, taskId)
  if (!request || request.runId !== coordinator.runId || coordinator.connectorMode !== 'native') {
    return 'unavailable'
  }
  const coordinators = await readPegolottiConnectorCoordinators(profileId, logs)
  const current = () => {
    assertCurrent()
    return (
      latestConnectorWorkflowRequests(runtime, coordinators).get(request.origin)?.task.id === taskId
    )
  }
  return recoverConnectorWorkflowTask({
    ...recoveryPorts(runtime, profileId, logs, current),
    coordinator,
    taskId,
    origin: request.origin,
    ...(manual && { manual: true as const }),
    observe: (dispatch, guard) =>
      observeConnectorRecoveryWorker({
        runtime,
        coordinator,
        dispatch,
        origin: request.origin,
        assertCurrent: guard
      })
  })
}
