import { inspectPegolottiConnectorCandidateInProfile } from './pegolotti-connector-candidate-inspection'
export { inspectPegolottiConnectorCandidateInProfile } from './pegolotti-connector-candidate-inspection'
import { readPegolottiCoordinatorSnapshot } from './pegolotti-connector-coordinator-snapshot'
import { connectorPortalRequest } from './pegolotti-connector-portal-request'
import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import type { PegolottiConnectorRequestResult } from '../../shared/pegolotti-connector-checklist'
import { preparePegolottiConnectorCoordinator } from '../pegolotti/connector-authoring-coordinator'
import { readPegolottiConnectorCoordinator } from '../pegolotti/database-worker/connector-storage-client'
import { preparePegolottiConnectorAuthoringSource } from '../pegolotti/connector-authoring-source'
import {
  canResumePegolottiConnectorRequest,
  requestPegolottiConnector
} from '../pegolotti/connector-onboarding'
import { validatePegolottiConnectorRequest } from '../pegolotti/connector-request-input'
import { resumePegolottiConnectorAfterLogin } from '../pegolotti/connector-onboarding-resume'
import {
  openConnectorPortal,
  prepareConnectorPortal,
  readConnectorPortalOwnerStatus
} from '../pegolotti/connector-portal-onboarding'
import { PegolottiCandidateValidation } from '../pegolotti/maintenance-candidate-validation'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import {
  pegolottiConnectorDirectoryForProfile,
  pegolottiConnectorStoreForProfile,
  readPegolottiConnectorActivation,
  refreshPegolottiConnectorActivation
} from './pegolotti-connector-activation'
import { publishPegolottiLogs } from './pegolotti-incident-dispatch'
import {
  recordConnectorCommercialSelection,
  readConnectorTaskLinkedRecords,
  recordConnectorIdentityOrigins,
  recordConnectorLinkedOrigin
} from '../pegolotti/connector-commercial-selection'
import { startConnectorTask } from '../pegolotti/connector-onboarding-worker'
import { readPegolottiConnectorSharingRequirement } from '../pegolotti/connector-ai-sharing'
import { requestPegolottiConnectorReview } from './pegolotti-connector-review-request'
import { pegolottiConnectorPortalSignIn } from './pegolotti-supplier-automatic-sign-in'

const connectorTaskId = z.string().regex(/^task_[a-f0-9]{12}$/)

export async function openPegolottiConnectorPortal(
  runtime: OrcaRuntimeService,
  profileId: string,
  getLogs: () => PegolottiLogStore,
  taskId: string,
  // Only the owner's own preparation lifts a sign-in window the owner closed.
  prepareOnly: false | 'owner' | 'worker' = false,
  isOriginCurrent: () => boolean = () => true
): Promise<void> {
  if (!isOriginCurrent()) {
    throw new Error('Cette demande de connecteur est indisponible dans le profil actif.')
  }
  const context = await connectorPortalRequest(runtime, profileId, getLogs, taskId)
  if (!context || !isOriginCurrent()) {
    throw new Error('Cette demande de connecteur est indisponible dans le profil actif.')
  }
  const { request } = context
  // The caller's ownership gates this preparation only; the owner's window follows the request.
  const isCurrent = context.isLive
  if ((await readPegolottiConnectorActivation(taskId))?.status === 'activated') {
    return
  }
  if (!isOriginCurrent()) {
    throw new Error('Cette demande de connecteur est indisponible dans le profil actif.')
  }
  const input = {
    profileId,
    taskId,
    name: request.name,
    origin: request.origin,
    portal: request.portal,
    isCurrent,
    ...pegolottiConnectorPortalSignIn(profileId, request.origin, request.name, isCurrent),
    onDestinationSelected: (candidate: Parameters<typeof recordConnectorCommercialSelection>[3]) =>
      recordConnectorCommercialSelection(runtime, taskId, request.seedOrigin, candidate, isCurrent),
    linkedOrigins: request.linkedOrigins,
    onLinkedOriginAdmitted: (linked: Parameters<typeof recordConnectorLinkedOrigin>[2]) =>
      recordConnectorLinkedOrigin(runtime, taskId, linked, isCurrent),
    identityOrigins: request.identityOrigins,
    onIdentityOriginsObserved: (origins: readonly string[]) =>
      recordConnectorIdentityOrigins(runtime, taskId, request.origin, origins, isCurrent),
    readLinkedRecords: () => readConnectorTaskLinkedRecords(runtime, taskId, request.origin),
    onConnected: async () => {
      const fresh = await connectorPortalRequest(runtime, profileId, getLogs, taskId)
      if (!fresh) {
        throw new Error('La demande de connecteur a changé pendant la connexion.')
      }
      const { coordinator, isCurrent } = fresh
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
    prepareConnectorPortal(input, prepareOnly === 'owner')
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
  const store = state.store
  if (!store?.isPegolottiDesktopProfile()) {
    return { agent: 'not-configured' }
  }
  const logs = getLogs()
  const connectorStore = pegolottiConnectorStoreForProfile(profileId)
  const { coordinator: legacy } = await logs.maintenance()
  const reusable =
    legacy && (await canResumePegolottiConnectorRequest(runtime, legacy, origin, connectorStore))
      ? legacy
      : undefined
  const directory = pegolottiConnectorDirectoryForProfile(profileId)
  const scope = await readPegolottiConnectorSharingRequirement(
    runtime,
    profileId,
    directory,
    () => store.getSettings(),
    assertProfile,
    reusable
  )
  if (state.store !== store) {
    throw new Error('Le profil a changé pendant la demande.')
  }
  if (scope) {
    return { agent: 'sharing-required', scope }
  }
  const coordinator =
    reusable ??
    (await preparePegolottiConnectorCoordinator(runtime, profileId, directory, assertProfile))
  const snapshot = await readPegolottiCoordinatorSnapshot(runtime, profileId, logs, { origin })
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
    connectorStore,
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
    await openPegolottiConnectorPortal(runtime, profileId, getLogs, result.task.taskId, 'owner')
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
  ipcMain.handle('pegolotti:requestConnectorReview', (event, input: unknown) => {
    requireMainWindow(event)
    return requestPegolottiConnectorReview(requireRuntime(), input, getLogs, () => {
      try {
        requireMainWindow(event)
        return true
      } catch {
        return false
      }
    })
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
      if (request?.isLive()) {
        return readConnectorPortalOwnerStatus(profileId, taskId)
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
