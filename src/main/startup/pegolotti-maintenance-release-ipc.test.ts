import type { IpcMainInvokeEvent } from 'electron'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { PegolottiLog, PegolottiMaintenanceCoordinator } from '../../shared/pegolotti-logs'
import { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { PegolottiCandidateValidation } from '../pegolotti/maintenance-candidate-validation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { pegolottiMaintenanceDeliveryProof } from './pegolotti-maintenance-delivery-proof'
import { registerPegolottiMaintenanceReleaseIpc } from './pegolotti-maintenance-release-ipc'

const host = vi.hoisted(() => ({
  handlers: new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>(),
  choose: vi.fn(async () => ({ filePaths: ['signed-fixture'], canceled: false })),
  worker: vi.fn(),
  inspect: vi.fn(),
  launch: vi.fn(),
  runtime: {},
  profile: { profile: { id: 'test-restaurant' } }
}))
vi.mock('electron', () => ({
  app: { isPackaged: true, getVersion: () => '1.0.0' },
  BrowserWindow: { fromWebContents: () => ({}) },
  dialog: { showOpenDialog: host.choose },
  ipcMain: { handle: (name: string, handler: never) => host.handlers.set(name, handler) }
}))
vi.mock('./main-process-state', () => ({
  mainProcessState: {
    runtime: host.runtime,
    activeOrcaProfile: host.profile,
    store: { getSettings: () => ({ pegolottiExpertMode: true }) }
  }
}))
vi.mock('../pegolotti/connector-onboarding', () => ({
  readPegolottiConnectorRepairTask: () => null
}))
vi.mock('../pegolotti/incident-orchestration', () => ({ readPegolottiIncidentWorker: host.worker }))
vi.mock('../pegolotti/maintenance-incident-inspection', () => ({
  inspectPegolottiMaintenanceIncident: host.inspect
}))
vi.mock('../pegolotti/maintenance-install-windows', () => ({
  startPegolottiSignedInstall: host.launch
}))
vi.mock('../pegolotti/maintenance-install-observation', () => ({
  observePegolottiInstallStartup: vi.fn()
}))
vi.mock('../pegolotti/maintenance-release-publisher', () => ({
  importPegolottiSignedRelease: vi.fn(),
  readPegolottiReleasePublisher: () => ({})
}))
vi.mock('./pegolotti-incident-dispatch', () => ({ publishPegolottiLogs: vi.fn() }))
vi.mock('./pegolotti-profile-service', () => ({ getPegolottiServiceForProfile: vi.fn() }))
afterEach(() => vi.unstubAllGlobals())

it('requires the exact verified candidate and rechecks authority after the native folder selection', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-native-release-'))
  const logs = new PegolottiLogStore(root, '1.0.0+aaaaaaaaaaaa')
  const scope = {
    profileId: 'test-restaurant',
    incidentId: '3c1a8744-660e-4d72-af53-0abbc9b5b630',
    taskId: 'task_123456789012',
    dispatchId: 'dispatch-signed-fixture'
  }
  const source = {
    status: 'checks-required',
    worktreeId: 'fixture::maintenance',
    baseCommit: 'a'.repeat(40),
    commit: 'b'.repeat(40)
  } as const
  const request = {
    source,
    scope,
    incidentBuild: '1.0.0+aaaaaaaaaaaa',
    incumbent: { commit: source.baseCommit, sha256: 'c'.repeat(64) },
    candidate: { commit: source.commit, sha256: 'd'.repeat(64) }
  }
  const coordinator: PegolottiMaintenanceCoordinator = {
    runId: 'run-maintenance',
    sessionId: 'maintenance',
    workspaceId: 'maintenance-worktree'
  }
  const incident: PegolottiLog = {
    id: scope.incidentId,
    build: request.incidentBuild,
    code: 'startup-failed',
    operation: 'startup',
    supplierId: null,
    category: 'incident',
    firstAt: '2026-11-18T12:00:00Z',
    lastAt: '2026-11-18T12:00:00Z',
    occurrences: 1,
    runId: null,
    httpStatus: null,
    retryAt: null
  }
  const runtime = host.runtime as OrcaRuntimeService
  let current = true
  try {
    await logs.maintenanceDelivery.recordSourceReview(request)
    await logs.maintenanceDelivery.recordValidation(request, {
      request,
      validation: {
        id: 'recipe',
        isolatedProfileId: 'isolated-recipe-fixture',
        cleanSource: true,
        measuredArtifactSha256: request.candidate.sha256,
        measuredIncumbentSha256: request.incumbent.sha256,
        typecheck: 'passed',
        regression: 'passed',
        isolatedStartup: 'passed',
        profileCompatibility: 'passed',
        rollbackCompatibility: 'passed',
        signedProofSha256: 'e'.repeat(64),
        signedVersions: { candidate: '1.0.1', incumbent: '1.0.0' }
      }
    })
    vi.stubGlobal('ORCA_BUILD_COMMIT', source.baseCommit)
    host.worker.mockReturnValue({
      runId: coordinator.runId,
      taskId: scope.taskId,
      dispatchId: scope.dispatchId,
      status: 'completed',
      workerState: 'succeeded'
    })
    host.inspect.mockImplementation(async () => logs.maintenanceDelivery.readSourceReview(scope))
    host.launch.mockResolvedValue('cancelled')
    registerPegolottiMaintenanceReleaseIpc(
      () => {},
      async () => {
        const delivery = pegolottiMaintenanceDeliveryProof(logs, () => current)
        return {
          incident,
          coordinator,
          profileId: scope.profileId,
          logs,
          runtime,
          delivery,
          assertCurrent: delivery.assertCurrent,
          isCurrent: delivery.isCurrent
        }
      },
      () => runtime,
      {} as PegolottiCandidateValidation,
      () => {},
      () => logs
    )
    const install = host.handlers.get('pegolotti:installSignedRelease')!
    const event = {} as IpcMainInvokeEvent
    const target = {
      ...scope,
      baseCommit: source.baseCommit,
      commit: source.commit,
      proofSha256: 'e'.repeat(64),
      candidateVersion: '1.0.1',
      incumbentVersion: '1.0.0'
    }
    expect(
      await install(event, scope.incidentId, { ...target, proofSha256: '0'.repeat(64) })
    ).toEqual({ status: 'refused', reason: 'source-changed' })
    expect(await install(event, scope.incidentId, target)).toEqual({ status: 'cancelled' })
    host.choose.mockImplementationOnce(async () => {
      current = false
      return { filePaths: ['signed-fixture'], canceled: false }
    })
    expect(await install(event, scope.incidentId, target)).toEqual({
      status: 'refused',
      reason: 'source-changed'
    })
  } finally {
    logs.dispose()
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
