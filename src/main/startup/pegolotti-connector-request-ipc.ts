import { readPegolottiCoordinatorSnapshot } from './pegolotti-connector-coordinator-snapshot'
import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import type { PegolottiConnectorRequestResult } from '../../shared/pegolotti-connector-checklist'
import { preparePegolottiConnectorCoordinator } from '../pegolotti/connector-authoring-coordinator'
import { readPegolottiConnectorCoordinator } from '../pegolotti/database-worker/connector-storage-client'
import { preparePegolottiConnectorAuthoringSource } from '../pegolotti/connector-authoring-source'
import {
  canResumePegolottiConnectorRequest,
  readPegolottiConnectorTask,
  readPegolottiConnectorTaskRequest,
  requestPegolottiConnector
} from '../pegolotti/connector-onboarding'
import { validatePegolottiConnectorRequest } from '../pegolotti/connector-request-input'
import { resumePegolottiConnectorAfterLogin } from '../pegolotti/connector-onboarding-resume'
import {
  openConnectorPortal,
  prepareConnectorPortal,
  readConnectorPortalStatus
} from '../pegolotti/connector-portal-onboarding'
import { PegolottiCandidateValidation } from '../pegolotti/maintenance-candidate-validation'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import {
  pegolottiConnectorDirectoryForProfile,
  pegolottiConnectorStoreForProfile,
  readPegolottiConnectorActivation,
  readPegolottiConnectorCoordinators,
  refreshPegolottiConnectorActivation
} from './pegolotti-connector-activation'
import { publishPegolottiLogs } from './pegolotti-incident-dispatch'
import { recordConnectorCommercialSelection } from '../pegolotti/connector-commercial-selection'
import { startConnectorTask } from '../pegolotti/connector-onboarding-worker'

const connectorTaskId = z.string().regex(/^task_[a-f0-9]{12}$/)

async function connectorPortalRequest(
  runtime: OrcaRuntimeService,
  profileId: string,
  getLogs: () => PegolottiLogStore,
  taskId: string
) {
  const request = readPegolottiConnectorTaskRequest(runtime, taskId)
  if (!request || request.repair) {
    return undefined
  }
  const snapshot = await readPegolottiCoordinatorSnapshot(runtime, profileId, getLogs())
  const coordinator = snapshot?.coordinators.find((entry) => entry.runId === request.runId)
  if (!coordinator || !snapshot) {
    return undefined
  }
  const isCurrent = snapshot.isCurrent
  if (!isCurrent()) {
    return undefined
  }
  return { request, coordinator, isCurrent }
}

async function openPegolottiConnectorPortal(
  runtime: OrcaRuntimeService,
  profileId: string,
  getLogs: () => PegolottiLogStore,
  taskId: string,
  prepareOnly = false
): Promise<void> {
  const context = await connectorPortalRequest(runtime, profileId, getLogs, taskId)
  if (!context) {
    throw new Error('Cette demande de connecteur est indisponible dans le profil actif.')
  }
  const { request, coordinator, isCurrent } = context
  if ((await readPegolottiConnectorActivation(taskId))?.status === 'activated') {
    return
  }
  const input = {
    profileId,
    taskId,
    name: request.name,
    origin: request.origin,
    portal: request.portal,
    isCurrent,
    onDestinationSelected: (candidate: Parameters<typeof recordConnectorCommercialSelection>[3]) =>
      recordConnectorCommercialSelection(runtime, taskId, request.seedOrigin, candidate, isCurrent),
    onConnected: async () => {
      const directory = pegolottiConnectorDirectoryForProfile(profileId)
      const authoring = await readPegolottiConnectorCoordinator(directory)
      const assertCurrent = () => {
        if (!isCurrent()) {
          throw new Error('La demande de connecteur a changé pendant la connexion.')
        }
      }
      let connectorSource = coordinator.connectorSource
      if (
        coordinator.connectorMode !== 'native' &&
        authoring?.runId === coordinator.runId &&
        authoring.sessionId === coordinator.sessionId
      ) {
        const { workspaceId, ...source } = await preparePegolottiConnectorAuthoringSource(
          runtime,
          directory,
          profileId,
          assertCurrent
        )
        if (workspaceId !== coordinator.workspaceId) {
          throw new Error('L’espace de rédaction des connecteurs a changé.')
        }
        connectorSource = source
      }
      await resumePegolottiConnectorAfterLogin(
        runtime,
        { ...coordinator, connectorSource },
        taskId,
        isCurrent,
        app.getVersion()
      )
      if (isCurrent()) {
        refreshPegolottiConnectorActivation()
        publishPegolottiLogs(profileId)
      }
    }
  }
  if (prepareOnly) {
    prepareConnectorPortal(input)
  } else {
    await openConnectorPortal(input)
  }
}

export async function requestPegolottiConnectorInProfile(
  runtime: OrcaRuntimeService,
  profileId: string,
  input: unknown,
  getLogs: () => PegolottiLogStore,
  isOriginCurrent: () => boolean = () => true
): Promise<PegolottiConnectorRequestResult> {
  const { origin } = validatePegolottiConnectorRequest(input)
  const profile = state.activeOrcaProfile
  const currentProfile = () =>
    state.activeOrcaProfile === profile &&
    state.runtime === runtime &&
    state.activeOrcaProfile?.profile.id === profileId &&
    isOriginCurrent()
  const assertProfile = () => {
    if (!currentProfile()) {
      throw new Error('Le profil a changé pendant la demande.')
    }
  }
  assertProfile()
  const logs = getLogs()
  const store = pegolottiConnectorStoreForProfile(profileId)
  const { coordinator: legacy } = await logs.maintenance()
  const coordinator =
    legacy && (await canResumePegolottiConnectorRequest(runtime, legacy, origin, store))
      ? legacy
      : await preparePegolottiConnectorCoordinator(
          runtime,
          profileId,
          pegolottiConnectorDirectoryForProfile(profileId),
          assertProfile
        )
  const snapshot = await readPegolottiCoordinatorSnapshot(runtime, profileId, logs)
  if (
    !snapshot?.coordinators.some(
      (entry) =>
        entry.runId === coordinator.runId &&
        entry.sessionId === coordinator.sessionId &&
        entry.workspaceId === coordinator.workspaceId
    )
  ) {
    throw new Error('La coordination du connecteur a changé.')
  }
  const isCurrent = () => currentProfile() && snapshot.isCurrent()
  let result = await requestPegolottiConnector(
    runtime,
    coordinator,
    input,
    app.getVersion(),
    isCurrent,
    store,
    () => {
      if (!isCurrent()) {
        throw new Error('La conversation de l’Agent Connecteurs a changé.')
      }
    },
    { waitForPortal: true }
  )
  assertProfile()
  refreshPegolottiConnectorActivation()
  publishPegolottiLogs(profileId)
  if (
    'task' in result &&
    ['ready', 'dispatched', 'blocked', 'failed', 'completed'].includes(result.task.status)
  ) {
    await openPegolottiConnectorPortal(runtime, profileId, getLogs, result.task.taskId, true)
    result = await startConnectorTask(
      runtime,
      coordinator,
      result.task,
      app.getVersion(),
      isCurrent
    )
  }
  return result
}

export async function inspectPegolottiConnectorCandidateInProfile(
  runtime: OrcaRuntimeService,
  profileId: string,
  logs: PegolottiLogStore,
  taskId: string,
  validator: PegolottiCandidateValidation,
  isOriginCurrent: () => boolean = () => true
) {
  const profile = state.activeOrcaProfile
  const isCurrent = () =>
    state.activeOrcaProfile === profile &&
    state.runtime === runtime &&
    state.activeOrcaProfile?.profile.id === profileId &&
    isOriginCurrent()
  if (!isCurrent()) {
    return { status: 'blocked', reason: 'source-changed' } as const
  }
  const task = readPegolottiConnectorTask(runtime, taskId)
  const coordinator =
    task &&
    (await readPegolottiConnectorCoordinators(profileId, logs)).find(
      (entry) => entry.runId === task.runId
    )
  if (!coordinator) {
    return { status: 'blocked', reason: 'unverified-attempt' } as const
  }
  const receipt = await readPegolottiConnectorActivation(taskId)
  if (receipt) {
    return receipt
  }
  const result = await validator.inspectConnector(runtime, coordinator, taskId)
  return isCurrent() &&
    (await readPegolottiConnectorCoordinators(profileId, logs)).some(
      (entry) =>
        entry.runId === coordinator.runId &&
        entry.sessionId === coordinator.sessionId &&
        entry.workspaceId === coordinator.workspaceId
    )
    ? result
    : ({ status: 'blocked', reason: 'source-changed' } as const)
}

export function registerPegolottiConnectorRequestIpc(
  requireMainWindow: (event: IpcMainInvokeEvent) => void,
  requireRuntime: () => OrcaRuntimeService,
  getLogs: () => PegolottiLogStore
): void {
  const validator = new PegolottiCandidateValidation()
  ipcMain.handle('pegolotti:requestConnector', async (event, input: unknown) => {
    requireMainWindow(event)
    const runtime = requireRuntime()
    const profileId = state.activeOrcaProfile?.profile.id
    if (!profileId) {
      return { agent: 'not-configured' } as const
    }
    return requestPegolottiConnectorInProfile(runtime, profileId, input, getLogs)
  })

  ipcMain.handle('pegolotti:inspectConnectorCandidate', async (event, id: unknown) => {
    requireMainWindow(event)
    const taskId = connectorTaskId.parse(id)
    const profileId = state.activeOrcaProfile?.profile.id
    if (!profileId) {
      return { status: 'blocked', reason: 'unverified-attempt' } as const
    }
    return inspectPegolottiConnectorCandidateInProfile(
      requireRuntime(),
      profileId,
      getLogs(),
      taskId,
      validator
    )
  })
  ipcMain.handle('pegolotti:readConnectorPortalStatus', async (event, id: unknown) => {
    requireMainWindow(event)
    const taskId = connectorTaskId.parse(id)
    const profileId = state.activeOrcaProfile?.profile.id
    if (profileId) {
      const request = await connectorPortalRequest(requireRuntime(), profileId, getLogs, taskId)
      requireMainWindow(event)
      if (request?.isCurrent()) {
        return readConnectorPortalStatus(profileId, taskId)
      }
    }
    return undefined
  })
  ipcMain.handle('pegolotti:openConnectorPortal', (event, id: unknown) => {
    requireMainWindow(event)
    const taskId = connectorTaskId.parse(id)
    const profileId = state.activeOrcaProfile?.profile.id
    if (!profileId) {
      throw new Error('Le profil Pegolotti est en cours de chargement.')
    }
    return openPegolottiConnectorPortal(requireRuntime(), profileId, getLogs, taskId)
  })
}
