import { pegolottiMaintenanceDeliveryProof } from './pegolotti-maintenance-delivery-proof'
import type { MaintenanceContext } from './pegolotti-maintenance-operations'
import { translateMain } from '../i18n/main-i18n'
import { app, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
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
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import { publishPegolottiLogs } from './pegolotti-incident-dispatch'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'

export function registerPegolottiMaintenanceReleaseIpc(
  requireExpert: (event: IpcMainInvokeEvent) => void,
  incidentContext: (event: IpcMainInvokeEvent, id: unknown) => Promise<MaintenanceContext>,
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
    const context = await incidentContext(event, id)
    context.assertCurrent()
    requireExpert(event)
    const { incident, coordinator, profileId, delivery } = context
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
    const journal = delivery.journal
    const matchesTarget = async (allowAuthorizedLaunch: boolean): Promise<boolean> => {
      if (!scope) {
        return false
      }
      if (expectedInstall) {
        return sameVerifiedSignedInstall(
          expectedInstall,
          await readVerifiedSignedInstall(journal, scope, allowAuthorizedLaunch)
        )
      }
      return (
        !expectedSource ||
        sameSignedReleaseSource(expectedSource, await readSignedReleaseSource(journal, scope))
      )
    }
    const isCurrent = (): boolean => {
      if (
        state.runtime !== runtime ||
        state.isQuitting ||
        state.activeOrcaProfile?.profile.id !== profileId ||
        state.store?.getSettings().pegolottiExpertMode !== true ||
        !context.isCurrent()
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
        current.workerState === 'succeeded'
      )
    }
    if (
      !scope ||
      !isCurrent() ||
      !(await matchesTarget(false)) ||
      readPegolottiConnectorRepairTask(runtime, coordinator, incident)
    ) {
      return { status: 'refused', reason: 'source-changed' }
    }
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) {
      return { status: 'refused', reason: 'source-changed' }
    }
    const picked = await dialog.showOpenDialog(window, {
      title: translateMain(
        'pegolotti.startup.pegolotti.maintenance.release.ipc.9ac26b41a0',
        'Choose the signed version folder'
      ),
      properties: ['openDirectory']
    })
    const directory = picked.filePaths[0]
    if (!isCurrent()) {
      return { status: 'refused', reason: 'source-changed' }
    }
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
    if (
      result.status !== 'desktop-source-reviewed' ||
      !isCurrent() ||
      !(await matchesTarget(false))
    ) {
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
                  translateMain(
                    'pegolotti.startup.maintenanceInstall.folderUnavailable',
                    'The update folder is unavailable.'
                  )
                )
              : translateMain(
                  'pegolotti.startup.maintenanceInstall.startFailed',
                  'The installation could not start.'
                )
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
      const installation = expectedSource ? await readVerifiedSignedInstall(journal, scope) : null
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
    const profile = state.activeOrcaProfile
    const profileId = profile?.profile.id
    const runtime = state.runtime
    const isCurrent = () => {
      try {
        requireMainWindow(event)
        return (
          state.runtime === runtime &&
          state.activeOrcaProfile === profile &&
          !state.isQuitting &&
          !event.sender.isDestroyed() &&
          !event.sender.isCrashed()
        )
      } catch {
        return false
      }
    }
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
    const delivery = pegolottiMaintenanceDeliveryProof(getLogs(), isCurrent)
    if (await observePegolottiInstallStartup(delivery.journal, profileId, isCurrent)) {
      publishPegolottiLogs(profileId)
    }
  })
}
