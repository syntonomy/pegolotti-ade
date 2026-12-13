import { beforeEach, expect, it, vi } from 'vitest'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import { pegolottiConnectorCancellationSpec } from '../pegolotti/connector-request-cancellation'
import { pegolottiCodexConnectorPortalTool } from './pegolotti-codex-connector-portal-tool'
import type * as connectorObservationActions from './pegolotti-codex-connector-observation-actions'

const fixture = vi.hoisted(() => {
  const record = vi.fn()
  const state: {
    runtime: unknown
    activeOrcaProfile: { profile: { id: string } } | null
  } = { runtime: undefined, activeOrcaProfile: null }
  return {
    state,
    record,
    task: {
      id: 'task_0123456789ab',
      run_id: 'run-fixture',
      status: 'dispatched',
      spec: 'Connecteur Pegolotti ADE https://supplier.example.com\nFournisseur demandé Fournisseur fictif',
      result: null
    },
    host: { deps: { store: { getRecord: record } } },
    dispatch: {
      id: 'ctx-first',
      task_id: 'task_0123456789ab',
      assignee_orca_session_id: 'native-worker',
      creator_orca_session_id: 'coordinator',
      creator_dispatch_id: null,
      capability_revoked_at: null,
      status: 'dispatched'
    },
    snapshot: vi.fn(),
    readEvidence: vi.fn(),
    readProgress: vi.fn()
  }
})
vi.mock('./main-process-state', () => ({ mainProcessState: fixture.state }))
vi.mock('../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => fixture.host
}))
vi.mock(
  '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-authority',
  () => ({
    resolveStructuredWorkerIdentityForSession: () => ({
      handle: 'structworker-fixture',
      paneKey: 'pane-fixture',
      sessionId: 'native-worker',
      worktreeId: 'connector-folder'
    })
  })
)
vi.mock('../pegolotti/connector-onboarding', () => ({
  readPegolottiConnectorTaskRequest: () => ({
    taskId: 'task_0123456789ab',
    runId: 'run-fixture',
    name: 'Fournisseur fictif',
    origin: 'https://supplier.example.com',
    portal: 'https://supplier.example.com/',
    status: fixture.task.status
  })
}))
vi.mock('./pegolotti-connector-coordinator-snapshot', () => ({
  readPegolottiCoordinatorSnapshot: fixture.snapshot
}))
vi.mock('../pegolotti/connector-portal-onboarding', () => ({
  getConnectorPortalDiscovery: () => ({ readEvidence: fixture.readEvidence })
}))
vi.mock('./pegolotti-codex-connector-observation-actions', async (original) => ({
  ...(await original<typeof connectorObservationActions>()),
  invokeConnectorObservationAction: async () => {
    if (fixture.task.status !== 'dispatched') {
      throw new Error('A completed task cannot prepare or observe its private portal.')
    }
    return undefined
  }
}))
vi.mock('./pegolotti-connector-activation', () => ({
  pegolottiConnectorStoreForProfile: () => ({}),
  activatePegolottiEasyCmdConnector: async () => false
}))
vi.mock('./pegolotti-profile-service', () => ({ getPegolottiServiceForProfile: () => ({}) }))
vi.mock('./pegolotti-codex-connector-progress', () => ({
  readConnectorImportProgress: fixture.readProgress
}))
vi.mock('./pegolotti-codex-connector-workflow-observation', () => ({
  checkpointConnectorPortalObservation: async () => {}
}))

const db = {
  getActiveDispatchForIdentity: () =>
    fixture.dispatch.status === 'dispatched' ? fixture.dispatch : undefined,
  getLatestDispatchForTerminal: () => fixture.dispatch,
  getDispatchContext: () => fixture.dispatch,
  getTask: () => fixture.task,
  getRun: () => ({
    id: 'run-fixture',
    coordinator_orca_session_id: 'coordinator',
    coordinator_orca_session_id_generation: 1,
    consumer_generation: 1
  })
}
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fixture implements only the orchestration reader used by worker-origin admission.
const runtime = { getOrchestrationDb: () => db } as unknown as OrcaRuntimeService
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: coordinator snapshots are replaced at their storage boundary.
const getLogs = () => ({}) as PegolottiLogStore
const origin = { sessionId: 'native-worker', workspaceId: 'connector-folder', fence: 7 }
function call() {
  return {
    ...origin,
    acquisitionGeneration: 'acquisition-original',
    threadId: 'thread-original',
    turnId: 'turn-current',
    callId: 'call-current',
    arguments: { chemin: '/catalogue' },
    signal: new AbortController().signal
  }
}

function nativeRecord(fence = origin.fence) {
  const record = agentSessionRecordFixture(
    agentSessionLeaseFixture({ sessionId: origin.sessionId, runtimeFence: fence })
  )
  record.provider = 'codex'
  record.location.workspaceId = origin.workspaceId
  record.location.workspaceKind = 'folder'
  return record
}

beforeEach(() => {
  vi.resetAllMocks()
  fixture.state.runtime = runtime
  fixture.state.activeOrcaProfile = { profile: { id: 'restaurant' } }
  fixture.dispatch = {
    ...fixture.dispatch,
    id: 'ctx-first',
    status: 'dispatched',
    capability_revoked_at: null
  }
  fixture.task.status = 'dispatched'
  fixture.task.spec =
    'Connecteur Pegolotti ADE https://supplier.example.com\nFournisseur demandé Fournisseur fictif'
  fixture.task.result = null
  fixture.record.mockReturnValue(nativeRecord())
  fixture.snapshot.mockResolvedValue({
    coordinators: [{ runId: 'run-fixture', sessionId: 'coordinator', connectorMode: 'native' }],
    isCurrent: () => true
  })
  fixture.readEvidence.mockImplementation(async () => ({
    path: '/catalogue',
    dispatch: fixture.dispatch.id
  }))
  fixture.readProgress.mockResolvedValue({
    success: true,
    text: JSON.stringify({ activation: { status: 'activated' }, import: { status: 'complete' } })
  })
})

it('allows only its completed native task progress after delivery and discards a superseded read', async () => {
  const tool = (await pegolottiCodexConnectorPortalTool(runtime, getLogs)(origin))!
  fixture.task.status = 'completed'
  fixture.dispatch.status = 'completed'
  const completed = await tool.invoke({ ...call(), arguments: { suivi: true } })
  expect(completed.success).toBe(true)
  expect(JSON.parse(completed.text)).toMatchObject({
    activation: { status: 'activated' },
    import: { status: 'complete' }
  })
  const reopened = (await pegolottiCodexConnectorPortalTool(runtime, getLogs)(origin))!
  expect(reopened).toBeDefined()
  expect((await reopened.invoke({ ...call(), arguments: { suivi: true } })).success).toBe(true)
  for (const action of [
    { rechercheLocale: 'fr11' },
    { suivi: true, signalerLectureLocale: 'Unité non établie.' },
    { suivi: true, rechercheLocale: '' },
    { suivi: true, rechercheLocale: 'x'.repeat(121) },
    { suivi: true, rechercheLocale: 'fr11', chemin: '/catalogue' },
    { chemin: '/catalogue' },
    { connexion: true },
    { sitePublic: {} },
    { activer: 'easycmd' }
  ]) {
    expect((await reopened.invoke({ ...call(), arguments: action })).success).toBe(false)
  }
  const entered = Promise.withResolvers<void>()
  const progress = Promise.withResolvers<{ success: boolean; text: string }>()
  fixture.readProgress.mockImplementationOnce(() => {
    entered.resolve()
    return progress.promise
  })
  const pending = reopened.invoke({ ...call(), arguments: { suivi: true } })
  await entered.promise
  fixture.dispatch = { ...fixture.dispatch, id: 'ctx-retry' }
  progress.resolve({ success: true, text: JSON.stringify({ privateOldImport: true }) })
  const stale = await pending
  expect(stale.success).toBe(false)
  expect(stale.text).not.toContain('privateOldImport')
  fixture.snapshot.mockResolvedValue({
    coordinators: [{ runId: 'run-fixture', sessionId: 'coordinator' }],
    isCurrent: () => true
  })
  expect(await pegolottiCodexConnectorPortalTool(runtime, getLogs)(origin)).toBeUndefined()
})

it.each(['native', 'legacy'])(
  'uses the current retry when a %s connector keeps its original session',
  async (mode) => {
    if (mode === 'legacy') {
      const record = nativeRecord()
      record.location.workspaceKind = 'git-worktree'
      fixture.record.mockReturnValue(record)
      fixture.snapshot.mockResolvedValue({
        coordinators: [{ runId: 'run-fixture', sessionId: 'coordinator' }],
        isCurrent: () => true
      })
    }
    const tool = (await pegolottiCodexConnectorPortalTool(runtime, getLogs)(origin))!
    fixture.dispatch = { ...fixture.dispatch, id: 'ctx-retry' }
    const result = await tool.invoke(call())
    expect(result.success).toBe(true)
    expect(JSON.parse(result.text)).toEqual({ path: '/catalogue', dispatch: 'ctx-retry' })
  }
)

it('refuses another profile or an obsolete session lease', async () => {
  const tool = (await pegolottiCodexConnectorPortalTool(runtime, getLogs)(origin))!
  expect((await tool.invoke({ ...call(), fence: 6 })).success).toBe(false)
  fixture.state.activeOrcaProfile = { profile: { id: 'other-restaurant' } }
  expect((await tool.invoke(call())).success).toBe(false)
  fixture.state.activeOrcaProfile = { profile: { id: 'restaurant' } }
  fixture.record.mockReturnValue(nativeRecord(8))
  expect((await tool.invoke(call())).success).toBe(false)
})

it('discards an old observation when a retry takes over during its read', async () => {
  const entered = Promise.withResolvers<void>()
  const observation = Promise.withResolvers<{ path: string; dispatch: string }>()
  fixture.readEvidence.mockImplementationOnce(() => {
    entered.resolve()
    return observation.promise
  })
  const tool = (await pegolottiCodexConnectorPortalTool(runtime, getLogs)(origin))!
  const pending = tool.invoke(call())
  await entered.promise
  fixture.dispatch = { ...fixture.dispatch, id: 'ctx-retry' }
  observation.resolve({ path: '/catalogue', dispatch: 'ctx-first' })
  const stale = await pending
  expect(stale.success).toBe(false)
  expect(stale.text).not.toContain('ctx-first')
  const current = await tool.invoke(call())
  expect(current.success).toBe(true)
  expect(JSON.parse(current.text)).toEqual({ path: '/catalogue', dispatch: 'ctx-retry' })
})

it('discards an in-flight observation and refuses further portal access after cancellation', async () => {
  const entered = Promise.withResolvers<void>()
  const observation = Promise.withResolvers<{ path: string; dispatch: string }>()
  fixture.readEvidence.mockImplementationOnce(() => {
    entered.resolve()
    return observation.promise
  })
  const tool = (await pegolottiCodexConnectorPortalTool(runtime, getLogs)(origin))!
  const pending = tool.invoke(call())
  await entered.promise
  fixture.task.spec = pegolottiConnectorCancellationSpec(fixture.task.spec, true)
  observation.resolve({ path: '/catalogue', dispatch: 'ctx-first' })
  expect((await pending).success).toBe(false)
  expect((await tool.invoke(call())).success).toBe(false)
})
