import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { readPegolottiSignedInstallChatCard } from '../../shared/pegolotti-signed-install-chat'
import type { PegolottiLog, PegolottiMaintenanceCoordinator } from '../../shared/pegolotti-logs'
import {
  initializeMaintenanceDeliveryJournal,
  MaintenanceDeliveryJournal
} from '../pegolotti/maintenance-delivery-journal'
import type { startPegolottiSignedInstall } from '../pegolotti/maintenance-install-windows'
import type { PegolottiCandidateValidation } from '../pegolotti/maintenance-candidate-validation'
import type { PegolottiLogStore } from '../pegolotti/pegolotti-logs'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import Database from '../sqlite/sync-database'
import { pegolottiCodexSignedInstallTool } from './pegolotti-codex-signed-install-tool'
import { registerPegolottiMaintenanceReleaseIpc } from './pegolotti-maintenance-release-ipc'

const host = vi.hoisted(() => ({
  handlers: new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>(),
  choose: vi.fn(async () => ({ filePaths: ['signed-fixture'], canceled: false })),
  origin: vi.fn(),
  context: vi.fn(),
  worker: vi.fn(),
  inspect: vi.fn(),
  importRelease: vi.fn(),
  launch: vi.fn(),
  runtime: {},
  profileId: 'test-restaurant',
  expertMode: true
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
    get activeOrcaProfile() {
      return { profile: { id: host.profileId } }
    },
    store: { getSettings: () => ({ pegolottiExpertMode: host.expertMode }) }
  }
}))
vi.mock('./pegolotti-codex-principal-origin', () => ({ pegolottiPrincipalToolOrigin: host.origin }))
vi.mock('./pegolotti-maintenance-operations', () => ({ pegolottiMaintenanceContext: host.context }))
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
  importPegolottiSignedRelease: host.importRelease,
  readPegolottiReleasePublisher: () => ({})
}))
vi.mock('./pegolotti-incident-dispatch', () => ({ publishPegolottiLogs: vi.fn() }))
vi.mock('./pegolotti-ipc', () => ({ getPegolottiServiceForProfile: vi.fn() }))

afterEach(() => vi.unstubAllGlobals())

it('carries the principal’s exact signed candidate to the native confirmation and rejects an obsolete proof', async () => {
  const db = new Database(':memory:')
  try {
    initializeMaintenanceDeliveryJournal(db)
    const journal = new MaintenanceDeliveryJournal((work) => work(db))
    const incidentId = '3c1a8744-660e-4d72-af53-0abbc9b5b630'
    const scope = {
      profileId: 'test-restaurant',
      incidentId,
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
    const coordinator = { runId: 'run-maintenance' } as PegolottiMaintenanceCoordinator
    const incident = { id: incidentId, build: request.incidentBuild } as PegolottiLog
    const logs = {
      maintenanceDelivery: journal,
      maintenance: () => ({ coordinator })
    } as PegolottiLogStore
    const runtime = host.runtime as OrcaRuntimeService
    const context = { incident, coordinator, profileId: scope.profileId, logs }
    journal.recordSourceReview(request)
    vi.stubGlobal('ORCA_BUILD_COMMIT', source.baseCommit)
    host.origin.mockReturnValue({
      profileId: scope.profileId,
      call: () => ({ isCurrent: () => true, caller: async () => ({}) })
    })
    host.context.mockReturnValue({ ...context, assertCurrent: () => {} })
    host.worker.mockReturnValue({
      runId: coordinator.runId,
      taskId: scope.taskId,
      dispatchId: scope.dispatchId,
      status: 'completed',
      workerState: 'succeeded'
    })
    host.inspect.mockImplementation(async () => journal.readSourceReview(scope))
    const origin = { sessionId: 'principal', workspaceId: 'assistant', fence: 2 }
    const tool = pegolottiCodexSignedInstallTool(runtime, () => logs)(origin)!
    const invoke = () =>
      tool.invoke({
        ...origin,
        acquisitionGeneration: 'generation',
        threadId: 'thread',
        turnId: 'turn',
        callId: 'call',
        arguments: { incident: incidentId },
        signal: new AbortController().signal
      })
    const response = await invoke()
    expect(response.success).toBe(true)
    const card = readPegolottiSignedInstallChatCard(response.text)!
    expect(card).toEqual({
      ...scope,
      baseCommit: source.baseCommit,
      commit: source.commit,
      kind: 'signed-install',
      stage: 'verification-required'
    })
    expect(host.choose).not.toHaveBeenCalled()
    expect(host.launch).not.toHaveBeenCalled()

    host.importRelease.mockImplementation(async () => {
      journal.recordValidation(request, {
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
      return { status: 'recorded', review: journal.readSourceReview(scope) }
    })
    registerPegolottiMaintenanceReleaseIpc(
      () => {},
      () => context,
      () => runtime,
      {} as PegolottiCandidateValidation,
      () => {},
      () => logs
    )
    const event = {} as IpcMainInvokeEvent
    const { kind: _kind, stage: _stage, ...target } = card
    const nativeVerify = host.handlers.get('pegolotti:importSignedRelease')!
    const nativeInstall = host.handlers.get('pegolotti:installSignedRelease')!
    const receipt = await nativeVerify(event, incidentId, target)
    const installation = {
      ...target,
      proofSha256: 'e'.repeat(64),
      candidateVersion: '1.0.1',
      incumbentVersion: '1.0.0'
    }
    expect(receipt).toMatchObject({ status: 'recorded', installation })
    expect(readPegolottiSignedInstallChatCard((await invoke()).text)).toEqual({
      ...installation,
      kind: 'signed-install',
      stage: 'verified'
    })
    expect(
      await nativeInstall(event, incidentId, { ...installation, proofSha256: '0'.repeat(64) })
    ).toEqual({ status: 'refused', reason: 'source-changed' })
    expect(host.choose).toHaveBeenCalledTimes(1)
    expect(host.launch).not.toHaveBeenCalled()
    host.launch.mockImplementation(
      async (input: Parameters<typeof startPegolottiSignedInstall>[0]) => {
        expect(input.review.scope).toEqual(scope)
        expect(input.isCurrent()).toBe(true)
        journal.authorize(scope, 'test-install-decision', {
          profileId: scope.profileId,
          processId: 100,
          instanceId: 'test-desktop'
        })
        expect(input.isCurrent()).toBe(true)
        journal.cancelUnstartedInstall(scope, 'test-install-decision')
        return 'cancelled'
      }
    )
    expect(await nativeInstall(event, incidentId, installation)).toEqual({ status: 'cancelled' })
    expect(host.launch).toHaveBeenCalledTimes(1)
    expect(journal.readActive(scope.profileId)).toBeNull()
  } finally {
    db.close()
  }
})
