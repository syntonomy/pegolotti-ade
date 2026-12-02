import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import type { PegolottiConnectorRequestResult } from '../../shared/pegolotti-connector-checklist'
import { preparePegolottiConnectorCoordinator } from '../pegolotti/connector-authoring-coordinator'
import { readPegolottiConnectorCoordinator } from '../pegolotti/connector-authoring-registration'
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
  readConnectorPortalStatus
} from '../pegolotti/connector-portal-onboarding'
import { PegolottiCandidateValidation } from '../pegolotti/maintenance-candidate-validation'
import type { PegolottiLogStore } from '../pegolotti/pegolotti-logs'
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

const connectorTaskId = z.string().regex(/^task_[a-f0-9]{12}$/)

function connectorPortalRequest(
  runtime: OrcaRuntimeService,
  profileId: string,
  getLogs: () => PegolottiLogStore,
  taskId: string
) {
  const request = readPegolottiConnectorTaskRequest(runtime, taskId)
  if (!request || request.repair) {
    return undefined
  }
  const coordinators = () => readPegolottiConnectorCoordinators(profileId, getLogs())
  const coordinator = coordinators().find((entry) => entry.runId === request.runId)
  if (!coordinator) {
    return undefined
  }
  const isCurrent = () =>
    state.runtime === runtime &&
    state.activeOrcaProfile?.profile.id === profileId &&
    coordinators().some(
      (entry) =>
        entry.runId === coordinator.runId &&
        entry.sessionId === coordinator.sessionId &&
        entry.workspaceId === coordinator.workspaceId
    )
  if (!isCurrent()) {
    return undefined
  }
  return { request, coordinator, isCurrent }
}

async function openPegolottiConnectorPortal(
  runtime: OrcaRuntimeService,
  profileId: string,
  getLogs: () => PegolottiLogStore,
  taskId: string
): Promise<void> {
  const context = connectorPortalRequest(runtime, profileId, getLogs, taskId)
  if (!context) {
    throw new Error('Cette demande de connecteur est indisponible dans le profil actif.')
  }
  const { request, coordinator, isCurrent } = context
  if (readPegolottiConnectorActivation(taskId)?.status === 'activated') {
    return
  }
  await openConnectorPortal({
    profileId,
    taskId,
    name: request.name,
    origin: request.origin,
    portal: request.portal,
    isCurrent,
    onConnected: async () => {
      const directory = pegolottiConnectorDirectoryForProfile(profileId)
      const authoring = readPegolottiConnectorCoordinator(directory)
      const assertCurrent = () => {
        if (!isCurrent()) {
          throw new Error('La demande de connecteur a changé pendant la connexion.')
        }
      }
      let connectorSource = coordinator.connectorSource
      if (authoring?.runId === coordinator.runId && authoring.sessionId === coordinator.sessionId) {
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
  })
}

export async function requestPegolottiConnectorInProfile(
  runtime: OrcaRuntimeService,
  profileId: string,
  input: unknown,
  getLogs: () => PegolottiLogStore,
  isOriginCurrent: () => boolean = () => true
): Promise<PegolottiConnectorRequestResult> {
  const { origin } = validatePegolottiConnectorRequest(input)
  const currentProfile = () =>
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
  const { coordinator: legacy } = logs.maintenance()
  const coordinator =
    legacy && canResumePegolottiConnectorRequest(runtime, legacy, origin, store)
      ? legacy
      : await preparePegolottiConnectorCoordinator(
          runtime,
          profileId,
          pegolottiConnectorDirectoryForProfile(profileId),
          assertProfile
        )
  const isCurrent = () =>
    currentProfile() &&
    readPegolottiConnectorCoordinators(profileId, logs).some(
      (entry) =>
        entry.runId === coordinator.runId &&
        entry.sessionId === coordinator.sessionId &&
        entry.workspaceId === coordinator.workspaceId
    )
  const result = await requestPegolottiConnector(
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
    void openPegolottiConnectorPortal(runtime, profileId, getLogs, result.task.taskId).catch(() => {
      console.warn('[pegolotti] Le portail de connexion du nouveau fournisseur reste à ouvrir.')
    })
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
  const isCurrent = () =>
    state.runtime === runtime &&
    state.activeOrcaProfile?.profile.id === profileId &&
    isOriginCurrent()
  if (!isCurrent()) {
    return { status: 'blocked', reason: 'source-changed' } as const
  }
  const task = readPegolottiConnectorTask(runtime, taskId)
  const coordinator =
    task &&
    readPegolottiConnectorCoordinators(profileId, logs).find((entry) => entry.runId === task.runId)
  if (!coordinator) {
    return { status: 'blocked', reason: 'unverified-attempt' } as const
  }
  const receipt = readPegolottiConnectorActivation(taskId)
  if (receipt) {
    return receipt
  }
  const result = await validator.inspectConnector(runtime, coordinator, taskId)
  return isCurrent() &&
    readPegolottiConnectorCoordinators(profileId, logs).some(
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
  ipcMain.handle('pegolotti:readConnectorPortalStatus', (event, id: unknown) => {
    requireMainWindow(event)
    const taskId = connectorTaskId.parse(id)
    const profileId = state.activeOrcaProfile?.profile.id
    if (profileId && connectorPortalRequest(requireRuntime(), profileId, getLogs, taskId)) {
      return readConnectorPortalStatus(profileId, taskId)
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
