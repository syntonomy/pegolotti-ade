import { app, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { PegolottiLog, PegolottiMaintenanceCoordinator } from '../../shared/pegolotti-logs'
import {
  pegolottiBuildSourceRef,
  type PegolottiSignedReleaseInstall
} from '../../shared/pegolotti-maintenance-validation'
import {
  pegolottiSignedReleaseSourceSchema,
  pegolottiVerifiedSignedInstallSchema
} from '../../shared/pegolotti-signed-install-chat'
import { readPegolottiConnectorRepairTask } from '../pegolotti/connector-onboarding'
import { readPegolottiIncidentWorker } from '../pegolotti/incident-orchestration'
import type { PegolottiCandidateValidation } from '../pegolotti/maintenance-candidate-validation'
import { inspectPegolottiMaintenanceIncident } from '../pegolotti/maintenance-incident-inspection'
import { observePegolottiInstallStartup } from '../pegolotti/maintenance-install-observation'
import { startPegolottiSignedInstall } from '../pegolotti/maintenance-install-windows'
import {
  importPegolottiSignedRelease,
  readPegolottiReleasePublisher
} from '../pegolotti/maintenance-release-publisher'
import {
  readSignedReleaseSource,
  readVerifiedSignedInstall,
  sameSignedReleaseSource,
  sameVerifiedSignedInstall
} from '../pegolotti/maintenance-signed-install-target'
import type { PegolottiLogStore } from '../pegolotti/pegolotti-logs'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import { publishPegolottiLogs } from './pegolotti-incident-dispatch'
import { getPegolottiServiceForProfile } from './pegolotti-ipc'

export function registerPegolottiMaintenanceReleaseIpc(
  requireExpert: (event: IpcMainInvokeEvent) => void,
  incidentContext: (
    event: IpcMainInvokeEvent,
    id: unknown
  ) => {
    incident: PegolottiLog
    coordinator: PegolottiMaintenanceCoordinator
    profileId: string
    logs: PegolottiLogStore
  },
  requireRuntime: () => OrcaRuntimeService,
  validator: PegolottiCandidateValidation,
  requireMainWindow: (event: IpcMainInvokeEvent) => void,
  getLogs: () => PegolottiLogStore
): void {
  const handle = async (
    event: IpcMainInvokeEvent,
    id: unknown,
    install: boolean,
    expectedTarget?: unknown
  ): Promise<PegolottiSignedReleaseInstall> => {
    requireExpert(event)
    const expectedInstall =
      install && expectedTarget !== undefined
        ? pegolottiVerifiedSignedInstallSchema.safeParse(expectedTarget).data
        : undefined
    const expectedSource =
      !install && expectedTarget !== undefined
        ? pegolottiSignedReleaseSourceSchema.safeParse(expectedTarget).data
        : undefined
    if (expectedTarget !== undefined && !(expectedInstall || expectedSource)) {
      return { status: 'refused', reason: 'source-changed' }
    }
    const { incident, coordinator, profileId, logs } = incidentContext(event, id)
    const runtime = requireRuntime()
    const publisher = readPegolottiReleasePublisher()
    if (!publisher) {
      return { status: 'refused', reason: 'publisher-unconfigured' }
    }
    const buildCommit = typeof ORCA_BUILD_COMMIT === 'string' ? ORCA_BUILD_COMMIT : ''
    if (!app.isPackaged || !/^[a-f0-9]{12,64}$/.test(buildCommit)) {
      return { status: 'refused', reason: 'version-unknown' }
    }
    const worker = readPegolottiIncidentWorker(runtime, incident.id)
    const scope = worker
      ? { profileId, incidentId: incident.id, taskId: worker.taskId, dispatchId: worker.dispatchId }
      : null
    const journal = logs.maintenanceDelivery
    const matchesTarget = (allowAuthorizedLaunch: boolean): boolean => {
      if (!scope) {
        return false
      }
      if (expectedInstall) {
        return sameVerifiedSignedInstall(
          expectedInstall,
          readVerifiedSignedInstall(journal, scope, allowAuthorizedLaunch)
        )
      }
      return (
        !expectedSource ||
        sameSignedReleaseSource(expectedSource, readSignedReleaseSource(journal, scope))
      )
    }
    const isCurrent = (): boolean => {
      if (
        state.runtime !== runtime ||
        state.isQuitting ||
        state.activeOrcaProfile?.profile.id !== profileId ||
        state.store?.getSettings().pegolottiExpertMode !== true ||
        logs.maintenance().coordinator?.runId !== coordinator.runId
      ) {
        return false
      }
      const current = readPegolottiIncidentWorker(runtime, incident.id)
      return Boolean(
        worker &&
        current?.dispatchId === worker.dispatchId &&
        current.taskId === worker.taskId &&
        current.runId === coordinator.runId &&
        current.status === 'completed' &&
        current.workerState === 'succeeded' &&
        matchesTarget(true)
      )
    }
    if (
      !scope ||
      !isCurrent() ||
      !matchesTarget(false) ||
      readPegolottiConnectorRepairTask(runtime, coordinator, incident)
    ) {
      return { status: 'refused', reason: 'source-changed' }
    }
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) {
      return { status: 'refused', reason: 'source-changed' }
    }
    const picked = await dialog.showOpenDialog(window, {
      title: 'Choisir le dossier de la version signée',
      properties: ['openDirectory']
    })
    const directory = picked.filePaths[0]
    if (picked.canceled || !directory) {
      return { status: 'cancelled' }
    }
    const result = await inspectPegolottiMaintenanceIncident({
      runtime,
      coordinator,
      profileId,
      incident,
      validator,
      journal,
      isCurrent
    })
    if (result.status !== 'desktop-source-reviewed' || !isCurrent() || !matchesTarget(false)) {
      return { status: 'refused', reason: 'source-changed' }
    }
    const incidentCommit = pegolottiBuildSourceRef(incident.build)
    if (
      !incidentCommit ||
      !buildCommit.startsWith(incidentCommit) ||
      !result.source.baseCommit.startsWith(buildCommit)
    ) {
      return { status: 'refused', reason: 'different-release' }
    }
    const review = {
      scope,
      incidentBuild: incident.build,
      source: result.source
    }
    if (install) {
      try {
        const status = await startPegolottiSignedInstall({
          directory,
          publisher,
          review,
          journal,
          window,
          isCurrent,
          hasActiveWork: () =>
            Boolean(
              runtime.getExistingOrchestrationDb()?.listTasksWithDispatch({ status: 'dispatched' })
                .length || getPegolottiServiceForProfile(profileId).hasMaintenanceConflict()
            )
        })
        return { status }
      } catch (error) {
        return {
          status: 'unavailable',
          message:
            error instanceof Error
              ? error.message.replace(
                  /^[A-Z]+:[^\n]*$/,
                  'Le dossier de mise à jour est indisponible.'
                )
              : 'L’installation n’a pas pu démarrer.'
        }
      }
    }
    const imported = await importPegolottiSignedRelease({
      directory,
      publisher,
      review,
      runningVersion: app.getVersion(),
      platform: process.platform,
      architecture: process.arch,
      journal,
      isCurrent
    })
    if (imported.status === 'recorded') {
      publishPegolottiLogs(profileId)
      const installation = expectedSource ? readVerifiedSignedInstall(journal, scope) : null
      if (installation) {
        return { ...imported, installation }
      }
    }
    return imported
  }
  ipcMain.handle('pegolotti:importSignedRelease', (event, id: unknown, expected?: unknown) =>
    handle(event, id, false, expected)
  )
  ipcMain.handle('pegolotti:installSignedRelease', (event, id: unknown, expected?: unknown) =>
    handle(event, id, true, expected)
  )
  ipcMain.handle('pegolotti:reportReleaseStartup', async (event, expectedProfile: unknown) => {
    requireMainWindow(event)
    const profileId = state.activeOrcaProfile?.profile.id
    const runtime = state.runtime
    const isCurrent = () =>
      state.runtime === runtime && state.activeOrcaProfile?.profile.id === profileId
    if (
      !profileId ||
      profileId !== expectedProfile ||
      !runtime ||
      !state.store ||
      event.sender.isDestroyed() ||
      event.sender.isCrashed()
    ) {
      return
    }
    if (await observePegolottiInstallStartup(getLogs().maintenanceDelivery, profileId, isCurrent)) {
      publishPegolottiLogs(profileId)
    }
  })
}
