import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import {
  disposePegolottiConnectorStorage,
  reservePegolottiConnectorSession
} from '../pegolotti/database-worker/connector-storage-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { pegolottiCodexConnectorPortalTool } from './pegolotti-codex-connector-portal-tool'
import {
  pegolottiConnectorStoreForProfile,
  startPegolottiConnectorActivation,
  stopPegolottiConnectorActivation
} from './pegolotti-connector-activation'

const fixture = vi.hoisted(() => {
  const state: {
    runtime: unknown
    activeOrcaProfile: { profile: { id: string } }
  } = {
    runtime: undefined,
    activeOrcaProfile: { profile: { id: 'restaurant' } }
  }
  return {
    root: '',
    state,
    record: vi.fn(),
    articles: vi.fn(),
    verifyAccount: vi.fn(),
    coordinatorRevision: 0,
    coordinator: {
      runId: 'run-fixture',
      sessionId: 'coordinator',
      workspaceId: 'connector-folder',
      connectorMode: 'native' as const
    },
    request: {
      taskId: 'task_0123456789ab',
      runId: 'run-fixture',
      name: 'Grossiste de recette',
      origin: 'https://grossiste.example.com',
      portal: 'https://grossiste.example.com/',
      status: 'dispatched'
    },
    task: {
      status: 'dispatched',
      spec: 'Connecteur Pegolotti ADE https://grossiste.example.com'
    },
    dispatch: {
      id: 'ctx-first',
      task_id: 'task_0123456789ab',
      run_id: 'run-fixture',
      assignee_orca_session_id: 'native-worker',
      creator_orca_session_id: 'coordinator',
      creator_dispatch_id: null,
      capability_revoked_at: null,
      status: 'dispatched'
    }
  }
})

vi.mock('./main-process-state', () => ({ mainProcessState: fixture.state }))
vi.mock('../orca-profiles/profile-storage-paths', () => ({
  getOrcaProfileDirectory: () => fixture.root
}))
vi.mock('../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => host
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
  readPegolottiConnectorTaskRequest: () => fixture.request
}))
vi.mock('../pegolotti/connector-portal-onboarding', () => ({
  getConnectorPortalDiscovery: () => ({
    origin: 'https://grossiste.example.com',
    verifyEasyCmdAccount: fixture.verifyAccount,
    readEvidence: async () => ({ catalogueProtocol: 'easycmd' }),
    readCatalogue: async ({ scope }: { scope: string }) =>
      scope === 'articles' ? fixture.articles() : { rows: [{ id: '12', label: 'Produits' }] },
    readOrderEvidence: async () => ({}),
    readInvoiceEvidence: async () => ({})
  })
}))
vi.mock('./pegolotti-codex-connector-observation-actions', () => ({
  invokeConnectorObservationAction: async () => undefined
}))
vi.mock('./pegolotti-connector-workflow-recovery', () => ({
  startConnectorWorkflowRecovery: () => ({ stop() {}, refresh() {} })
}))

const host = { deps: { store: { getRecord: fixture.record } } }
const db = {
  getActiveDispatchForIdentity: () => fixture.dispatch,
  getDispatchContext: () => fixture.dispatch,
  getTask: () => fixture.task,
  getRun: () => ({
    coordinator_orca_session_id: 'coordinator',
    coordinator_orca_session_id_generation: 1,
    consumer_generation: 1
  }),
  listTasks: () => [],
  crewChanges: { subscribe: () => () => {} }
}
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fixture implements the orchestration readers used by native activation and worker admission.
const runtime = { getOrchestrationDb: () => db } as unknown as OrcaRuntimeService
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: native activation only reads the coordinator and its revision from the log store.
const logs = {
  get coordinatorRevision() {
    return fixture.coordinatorRevision
  },
  maintenance: async () => ({ coordinator: fixture.coordinator })
} as unknown as PegolottiLogStore
const origin = { sessionId: 'native-worker', workspaceId: 'connector-folder', fence: 7 }
const articlePage = { rows: [{ id: '213', label: 'Comté', priceHt: 7.5 }] }

beforeEach(async () => {
  fixture.root = await mkdtemp(join(tmpdir(), 'pegolotti-easycmd-activation-'))
  fixture.state.runtime = runtime
  fixture.coordinatorRevision = 0
  fixture.coordinator.sessionId = 'coordinator'
  fixture.articles.mockResolvedValue(articlePage)
  fixture.verifyAccount.mockResolvedValue(
    'faee776f791fff56ca8b0be26bb0edabe0fbc48190d010b629594eb43a60178e'
  )
  const record = agentSessionRecordFixture(agentSessionLeaseFixture(origin))
  record.provider = 'codex'
  record.location.workspaceId = origin.workspaceId
  record.location.workspaceKind = 'folder'
  fixture.record.mockReturnValue(record)
  startPegolottiConnectorActivation('restaurant', logs, () => {})
})

afterEach(async () => {
  stopPegolottiConnectorActivation()
  disposePegolottiConnectorStorage(join(fixture.root, 'pegolotti-ade'))
  await rm(fixture.root, { recursive: true, force: true })
})

async function activate() {
  const tool = (await pegolottiCodexConnectorPortalTool(runtime, () => logs)(origin))!
  return tool.invoke({
    ...origin,
    acquisitionGeneration: 'acquisition-original',
    threadId: 'thread-original',
    turnId: 'turn-current',
    callId: 'call-current',
    arguments: { activer: 'easycmd' },
    signal: new AbortController().signal
  })
}

it('persists Easy CMD activation and its verified account for deployment', async () => {
  expect((await activate()).success).toBe(true)
  await expect(
    pegolottiConnectorStoreForProfile('restaurant').read('bundled:task_0123456789ab')
  ).resolves.toMatchObject({
    status: 'activated',
    supplierId: 'connector-97850c1158aeaedb',
    portalProof: { source: 'portal', catalogue: 'sample-verified' }
  })
  await expect(
    pegolottiConnectorStoreForProfile('restaurant').activeDelivery('connector-97850c1158aeaedb')
  ).resolves.toMatchObject({
    verifiedAccountKey: 'faee776f791fff56ca8b0be26bb0edabe0fbc48190d010b629594eb43a60178e'
  })
})

it('refuses activation when coordinator authority changes during portal verification', async () => {
  const entered = Promise.withResolvers<void>()
  const articles = Promise.withResolvers<typeof articlePage>()
  fixture.articles.mockImplementationOnce(() => {
    entered.resolve()
    return articles.promise
  })
  const pending = activate()
  await entered.promise
  fixture.coordinator = { ...fixture.coordinator, sessionId: 'replacement-coordinator' }
  fixture.coordinatorRevision++
  articles.resolve(articlePage)
  expect((await pending).success).toBe(false)
  await expect(
    pegolottiConnectorStoreForProfile('restaurant').read('bundled:task_0123456789ab')
  ).resolves.toBeNull()
})

it('refuses a foreign registry mutation during portal verification', async () => {
  fixture.articles.mockImplementationOnce(async () => {
    await reservePegolottiConnectorSession(join(fixture.root, 'pegolotti-ade'), 'native')
    return articlePage
  })
  expect((await activate()).success).toBe(false)
  await expect(
    pegolottiConnectorStoreForProfile('restaurant').read('bundled:task_0123456789ab')
  ).resolves.toBeNull()
})

it('refuses activation when the account changes during portal verification', async () => {
  fixture.articles.mockImplementationOnce(async () => {
    fixture.verifyAccount.mockResolvedValue(
      '98c841cc06d43cd1439679af8985cf8f160cc3481e87d2c8064bbb4eac514f60'
    )
    return articlePage
  })
  expect((await activate()).success).toBe(false)
  await expect(
    pegolottiConnectorStoreForProfile('restaurant').read('bundled:task_0123456789ab')
  ).resolves.toBeNull()
})
