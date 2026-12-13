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
  reservePegolottiConnectorSession,
  savePegolottiConnectorCoordinator
} from '../pegolotti/database-worker/connector-storage-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { ConnectorRepair } from '../pegolotti/connector-repair-task'
import { easyCmdActivationVersion } from '../pegolotti/connector-easycmd-activation'
import { connectorWorkflowRole, newConnectorWorkflow } from '../pegolotti/connector-workflow-plan'
import { pegolottiCodexConnectorPortalTool } from './pegolotti-codex-connector-portal-tool'
import {
  pegolottiConnectorStoreForProfile,
  startPegolottiConnectorActivation,
  stopPegolottiConnectorActivation,
  activatePegolottiEasyCmdConnector
} from './pegolotti-connector-activation'

const fixture = vi.hoisted(() => {
  const state: {
    runtime: unknown
    activeOrcaProfile: { profile: { id: string } }
  } = {
    runtime: undefined,
    activeOrcaProfile: { profile: { id: 'restaurant' } }
  }
  const request: {
    taskId: string
    runId: string
    name: string
    origin: string
    portal: string
    status: string
    repair?: ConnectorRepair
  } = {
    taskId: 'task_0123456789ab',
    runId: 'run-fixture',
    name: 'Grossiste de recette',
    origin: 'https://grossiste.example.com',
    portal: 'https://grossiste.example.com/',
    status: 'dispatched'
  }
  return {
    root: '',
    state,
    record: vi.fn(),
    articles: vi.fn(),
    verifyAccount: vi.fn(),
    probe: vi.fn(),
    coordinatorRevision: 0,
    coordinator: {
      runId: 'run-fixture',
      sessionId: 'coordinator',
      workspaceId: 'connector-folder',
      connectorMode: 'native' as const
    },
    request,
    task: {
      status: 'dispatched',
      spec: 'Connecteur Pegolotti ADE https://grossiste.example.com'
    },
    dispatch: {
      id: 'ctx_0123456789ab',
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
  getStructuredAgentSessionHost: () => host,
  onStructuredAgentSessionHostChanged: () => () => {}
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
    verifyEasyCmdOrderDraft: async () => ({
      accountKey: await fixture.verifyAccount(),
      source: 'native-observation',
      form: 'editable-with-separate-submit',
      routes: 'verified'
    }),
    readEvidence: async () => ({ catalogueProtocol: 'easycmd' }),
    readCatalogue: async ({ scope }: { scope: string }) =>
      scope === 'articles' ? fixture.articles() : { rows: [{ id: '12', label: 'Produits' }] },
    readOrderEvidence: async () => ({}),
    readInvoiceEvidence: async () => ({})
  })
}))
vi.mock('../pegolotti/connector-live-cart-probe', () => ({ probeConnectorLiveCart: fixture.probe }))
vi.mock('./pegolotti-codex-connector-observation-actions', () => ({
  invokeConnectorObservationAction: async () => undefined
}))
const idleRecovery = () => ({ stop() {}, refresh() {} })

const host = {
  deps: { store: { getRecord: fixture.record } },
  subscribeTurnCompletions: () => () => {}
}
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
  fixture.request.taskId = 'task_0123456789ab'
  delete fixture.request.repair
  fixture.dispatch.task_id = fixture.request.taskId
  fixture.root = await mkdtemp(join(tmpdir(), 'pegolotti-easycmd-activation-'))
  fixture.state.runtime = runtime
  fixture.coordinatorRevision = 0
  fixture.coordinator.sessionId = 'coordinator'
  fixture.articles.mockResolvedValue(articlePage)
  fixture.verifyAccount.mockResolvedValue(
    'faee776f791fff56ca8b0be26bb0edabe0fbc48190d010b629594eb43a60178e'
  )
  fixture.probe.mockResolvedValue({
    operations: ['read', 'add', 'set-quantity', 'restore'],
    restored: true,
    accountKey: 'faee776f791fff56ca8b0be26bb0edabe0fbc48190d010b629594eb43a60178e'
  })
  const record = agentSessionRecordFixture(agentSessionLeaseFixture(origin))
  record.provider = 'codex'
  record.location.workspaceId = origin.workspaceId
  record.location.workspaceKind = 'folder'
  fixture.record.mockReturnValue(record)
  startPegolottiConnectorActivation('restaurant', logs, idleRecovery, () => {})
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
  const store = pegolottiConnectorStoreForProfile('restaurant')
  const prior = newConnectorWorkflow(fixture.request.taskId, fixture.request.origin, {
    dispatchId: fixture.dispatch.id,
    sessionId: 'native-worker',
    fence: 7
  })
  const cart = connectorWorkflowRole(prior, 'cart')
  cart.implementation = 'program'
  cart.implementationHash = 'a'.repeat(64)
  cart.fixtureHash = 'a'.repeat(64)
  const offer = connectorWorkflowRole(prior, 'offer')
  offer.implementation = 'program'
  offer.fixtureHash = 'b'.repeat(64)
  const conditions = connectorWorkflowRole(prior, 'orderConditions')
  Object.assign(
    conditions.steps.find(({ phase }) => phase === 'decouvrir')!,
    {
      state: 'verified',
      blockedBy: [],
      proofKind: 'native-observation'
    }
  )
  await store.saveWorkflow(prior, 0)
  const entered = Promise.withResolvers<void>()
  const probe = Promise.withResolvers<{
    operations: string[]
    restored: boolean
    accountKey: string
  }>()
  fixture.probe.mockImplementationOnce(() => {
    entered.resolve()
    return probe.promise
  })
  const pending = activate()
  await entered.promise
  try {
    const running = await store.readWorkflow(fixture.request.taskId, fixture.request.origin)
    expect(running?.steps.find(({ phase }) => phase === 'decouvrir')).toMatchObject({
      state: 'verified'
    })
    expect(running?.steps.find(({ phase }) => phase === 'recette-portail')).toMatchObject({
      state: 'running',
      blockedBy: []
    })
    for (const role of ['account', 'catalogue', 'cart', 'cartChange']) {
      expect(
        running?.roles
          .find((entry) => entry.role === role)
          ?.steps.find(({ phase }) => phase === 'recette-portail')
      ).toMatchObject({ state: 'running', blockedBy: [] })
    }
    expect(
      running?.roles
        .find(({ role }) => role === 'orderConditions')
        ?.steps.find(({ phase }) => phase === 'recette-portail')
    ).toMatchObject({ state: 'locked', blockedBy: ['recette-portail'] })
    expect(running?.portal).toBeUndefined()
    await expect(store.read('bundled:task_0123456789ab')).resolves.toBeNull()
  } finally {
    probe.resolve({
      operations: ['read', 'add', 'set-quantity', 'restore'],
      restored: true,
      accountKey: 'faee776f791fff56ca8b0be26bb0edabe0fbc48190d010b629594eb43a60178e'
    })
    await pending
  }
  expect((await pending).success).toBe(true)
  const workflow = await store.readWorkflow(fixture.request.taskId, fixture.request.origin)
  expect(workflow?.roles.find(({ role }) => role === 'cart')).toMatchObject({
    implementation: 'native'
  })
  expect(workflow?.roles.find(({ role }) => role === 'cart')?.fixtureHash).toBeUndefined()
  expect(workflow?.roles.find(({ role }) => role === 'offer')).toMatchObject({
    implementation: 'program',
    fixtureHash: 'b'.repeat(64)
  })
  expect(workflow?.fixture).toBeUndefined()
  expect(
    workflow?.roles
      .find(({ role }) => role === 'orderConditions')
      ?.steps.find(({ phase }) => phase === 'recette-portail')
  ).toMatchObject({ state: 'ready', blockedBy: [] })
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

it('refuses a stale write to the same supplier task during portal verification', async () => {
  fixture.articles.mockImplementationOnce(async () => {
    await pegolottiConnectorStoreForProfile('restaurant').stageNativeCandidate({
      taskId: fixture.request.taskId,
      dispatchId: 'ctx_dddddddddddd',
      sessionId: 'stale-worker',
      blob: '{}'
    })
    return articlePage
  })
  expect((await activate()).success).toBe(false)
  await expect(
    pegolottiConnectorStoreForProfile('restaurant').read('bundled:task_0123456789ab')
  ).resolves.toBeNull()
})

it('keeps a supplier activation while another supplier is requested and staged', async () => {
  const directory = join(fixture.root, 'pegolotti-ade')
  const store = pegolottiConnectorStoreForProfile('restaurant')
  const sessionId = await reservePegolottiConnectorSession(directory, 'native')
  const other = {
    sessionId,
    workspaceId: 'connector-folder',
    runId: 'run-other',
    connectorMode: 'native' as const
  }
  await savePegolottiConnectorCoordinator(directory, other)
  fixture.probe.mockImplementationOnce(async () => {
    await reservePegolottiConnectorSession(directory, 'native')
    await savePegolottiConnectorCoordinator(directory, other)
    await store.stageNativeCandidate({
      taskId: 'task_bbbbbbbbbbbb',
      dispatchId: 'ctx_bbbbbbbbbbbb',
      sessionId: 'other-worker',
      blob: '{}'
    })
    await store.complete(
      { taskId: 'task_cccccccccccc', dispatchId: 'ctx_cccccccccccc', commit: 'c'.repeat(40) },
      'checkout-missing'
    )
    return {
      operations: ['read', 'add', 'set-quantity', 'restore'],
      restored: true,
      accountKey: 'faee776f791fff56ca8b0be26bb0edabe0fbc48190d010b629594eb43a60178e'
    }
  })
  expect((await activate()).success).toBe(true)
  await expect(store.read('bundled:task_0123456789ab')).resolves.toMatchObject({
    status: 'activated',
    supplierId: 'connector-97850c1158aeaedb'
  })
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

it('keeps an uncertain native restoration blocked without producing an activation receipt', async () => {
  fixture.probe.mockRejectedValueOnce(new Error('Uncertain native restoration'))
  expect((await activate()).success).toBe(false)
  const store = pegolottiConnectorStoreForProfile('restaurant')
  await expect(store.read('bundled:task_0123456789ab')).resolves.toBeNull()
  const workflow = await store.readWorkflow(fixture.request.taskId, fixture.request.origin)
  expect(workflow?.steps.find(({ phase }) => phase === 'recette-portail')).toMatchObject({
    state: 'waiting-user',
    diagnosticCode: 'cart-restoration-unverified'
  })
  expect(
    workflow?.roles
      .find(({ role }) => role === 'cart')
      ?.steps.find(({ phase }) => phase === 'recette-portail')
  ).toMatchObject({
    state: 'waiting-user',
    blockedBy: [],
    diagnosticCode: 'cart-restoration-unverified'
  })
  expect(workflow?.fixture).toBeUndefined()
})

it('upgrades only the pinned native delivery on its verified account while retaining document capabilities', async () => {
  const store = pegolottiConnectorStoreForProfile('restaurant')
  const manifest = {
    version: 4 as const,
    protocol: 'easycmd' as const,
    name: fixture.request.name,
    origin: fixture.request.origin,
    documents: { orderDetails: true as const }
  }
  const accountKey = 'faee776f791fff56ca8b0be26bb0edabe0fbc48190d010b629594eb43a60178e'
  await store.complete(
    {
      taskId: 'task_111111111111',
      dispatchId: 'bundled:task_111111111111',
      commit: easyCmdActivationVersion(manifest)
    },
    manifest,
    {
      source: 'portal',
      protocol: 'easycmd',
      session: 'verified',
      catalogue: 'sample-verified',
      accountKey,
      orderEntry: 'direct'
    }
  )
  fixture.request.repair = {
    supplierId: 'connector-97850c1158aeaedb',
    incidentId: '11111111-1111-4111-8111-111111111111',
    reviewId: '22222222-2222-4222-8222-222222222222',
    replacesDispatchId: 'bundled:task_111111111111',
    operation: 'catalogue'
  }
  const workflow = {
    store,
    taskId: fixture.request.taskId,
    origin: fixture.request.origin,
    owner: { dispatchId: fixture.dispatch.id, sessionId: 'native-worker', fence: 7 },
    current: () => true
  }
  expect(
    await activatePegolottiEasyCmdConnector(
      'restaurant',
      fixture.request.taskId,
      fixture.dispatch.id,
      () => true,
      workflow
    )
  ).toBe(true)
  await expect(store.activeDelivery('connector-97850c1158aeaedb')).resolves.toMatchObject({
    dispatchId: 'bundled:task_0123456789ab',
    verifiedAccountKey: accountKey,
    manifest: { orderDraft: true, documents: { orderDetails: true } }
  })
  await expect(store.read('bundled:task_0123456789ab')).resolves.toMatchObject({
    portalProof: { orderEntry: 'editable-draft', orderDraft: { cart: { restored: true } } }
  })
})
