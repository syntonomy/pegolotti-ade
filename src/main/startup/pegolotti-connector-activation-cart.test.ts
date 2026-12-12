import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { pegolottiConnectorManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type * as pdfClient from '../google/google-pdf-text-client'
import type * as workerThreadChildProcess from '../worker-thread-child-process/worker-thread-child-process'
import { disposePegolottiConnectorStorage } from '../pegolotti/database-worker/connector-storage-client'
import {
  connectorWorkflowDigest,
  connectorWorkflowRole,
  newConnectorWorkflow
} from '../pegolotti/connector-workflow-plan'
import { runPegolottiConnectorRecipe } from '../pegolotti/connector-recipe'
import {
  pegolottiConnectorStoreForProfile,
  startPegolottiConnectorActivation,
  stopPegolottiConnectorActivation
} from './pegolotti-connector-activation'

const fixture = vi.hoisted(() => {
  const state: {
    runtime: unknown
    activeOrcaProfile: { profile: { id: string } }
  } = { runtime: undefined, activeOrcaProfile: { profile: { id: 'restaurant' } } }
  return {
    root: '',
    record: vi.fn(),
    state,
    request: {
      taskId: 'task_0123456789ab',
      runId: 'run-native',
      name: 'Grossiste',
      origin: 'https://grossiste.example.com',
      portal: 'https://grossiste.example.com/',
      status: 'completed'
    },
    dispatch: {
      id: 'ctx_0123456789ab',
      task_id: 'task_0123456789ab',
      run_id: 'run-native',
      assignee_orca_session_id: 'worker',
      creator_orca_session_id: 'coordinator',
      status: 'completed'
    }
  }
})
const live = {
  accountKey: 'account-a',
  cartRead: true as const,
  catalogueRead: {
    complete: true,
    pages: 1,
    products: 2,
    pricedProducts: 2,
    imageUrls: 0,
    minimums: 0,
    quantitySteps: 0,
    stockEvidence: 0
  }
}
vi.mock('./main-process-state', () => ({ mainProcessState: fixture.state }))
vi.mock('../orca-profiles/profile-storage-paths', () => ({
  getOrcaProfileDirectory: () => fixture.root
}))
vi.mock('../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => host,
  onStructuredAgentSessionHostChanged: () => () => {}
}))
vi.mock('../worker-thread-child-process/worker-thread-child-process', async (original) => ({
  ...(await original<typeof workerThreadChildProcess>()),
  canSpawnOnWorkerThread: () => false
}))
vi.mock('../google/google-pdf-text-client', async (original) => ({
  ...(await original<typeof pdfClient>()),
  pdfTextViaWorker: (await import('../google/google-pdf-text')).pdfText
}))
vi.mock('../pegolotti/connector-onboarding', () => ({
  readPegolottiConnectorTaskRequest: () => fixture.request
}))
vi.mock('../pegolotti/connector-portal-onboarding', () => ({
  getConnectorPortalDiscovery: () => undefined
}))
vi.mock('../pegolotti/supplier-connectors', () => ({
  verifySupplierConnectorLiveRead: async () => live
}))
vi.mock('../pegolotti/connector-activation-account', () => ({
  verifySupplierConnectorAccount: async () => 'account-a'
}))
vi.mock('./pegolotti-connector-workflow-recovery', () => ({
  startConnectorWorkflowRecovery: () => ({ stop() {}, refresh() {} })
}))
const host = {
  deps: { store: { getRecord: fixture.record } },
  subscribeTurnCompletions: () => () => {}
}

afterEach(async () => {
  stopPegolottiConnectorActivation()
  disposePegolottiConnectorStorage(join(fixture.root, 'pegolotti-ade'))
  await rm(fixture.root, { recursive: true, force: true })
  vi.restoreAllMocks()
})

async function activate(proof: 'missing' | 'unrestored' | 'foreign-owner' | 'restored') {
  vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
  fixture.root = await mkdtemp(join(tmpdir(), 'pegolotti-cart-activation-'))
  const db = {
    getTask: () => ({ id: fixture.request.taskId, status: 'completed', spec: '', result: null }),
    getDispatchContext: () => fixture.dispatch,
    getDispatchContextById: () => fixture.dispatch,
    listTasks: () => [{ id: fixture.request.taskId, status: 'completed' }],
    crewChanges: { subscribe: () => () => {} }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fixture implements the orchestration readers used by the real native activation follower.
  const runtime = { getOrchestrationDb: () => db } as unknown as OrcaRuntimeService
  fixture.state.runtime = runtime
  const owner = { dispatchId: fixture.dispatch.id, sessionId: 'worker', fence: 7 }
  const worker = agentSessionRecordFixture(
    agentSessionLeaseFixture({
      sessionId: 'worker',
      runtimeFence: 7
    })
  )
  fixture.record.mockReturnValue(worker)
  const manifest = pegolottiConnectorManifestSchema.parse({
    version: 1,
    name: 'Grossiste',
    origin: 'https://grossiste.example.com',
    loginPath: '/compte',
    routes: {
      account: '/api/me',
      catalogue: '/api/products',
      orders: '/api/orders',
      invoices: '/api/invoices',
      invoicePdf: '/api/invoice/pdf',
      cart: '/api/cart',
      cartMutation: '/api/cart/lines'
    },
    orderSource: 'portal'
  })
  const store = pegolottiConnectorStoreForProfile('restaurant')
  await store.stageNativeCandidate({
    taskId: fixture.request.taskId,
    dispatchId: fixture.dispatch.id,
    sessionId: 'worker',
    blob: JSON.stringify(manifest)
  })
  if (proof !== 'missing') {
    const record = newConnectorWorkflow(fixture.request.taskId, manifest.origin, owner)
    record.draft = { manifest: JSON.stringify(manifest), tests: [] }
    for (const role of ['account', 'catalogue', 'cart', 'cartChange', 'orderConditions'] as const) {
      const entry = connectorWorkflowRole(record, role)
      entry.fixtureHash = entry.implementationHash
      for (const step of entry.steps) {
        Object.assign(step, { state: 'verified', blockedBy: [], proofKind: 'native-read' })
      }
    }
    for (const step of record.steps.slice(0, 4)) {
      Object.assign(step, { state: 'verified', blockedBy: [], proofKind: 'native-read' })
    }
    record.fixture = {
      manifestDigest: connectorWorkflowDigest(manifest),
      roleHashes: record.roles.map(({ role, implementationHash }) => ({
        role,
        hash: implementationHash
      })),
      recipeProof: { ...(await runPegolottiConnectorRecipe(manifest)), liveRead: live }
    }
    record.portal = {
      manifestDigest: connectorWorkflowDigest(manifest),
      owner: proof === 'foreign-owner' ? { ...owner, fence: 8 } : owner,
      accountFingerprint: connectorWorkflowDigest('account-a'),
      cartRestored: proof !== 'unrestored',
      verifiedAt: 1_000_000
    }
    await store.saveWorkflow(record, 0)
  }
  const receipt = Promise.withResolvers<PegolottiConnectorReceipt>()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: startup reads only the native coordinator and its revision from this log fixture.
  const logs = {
    coordinatorRevision: 0,
    maintenance: async () => ({
      coordinator: {
        runId: 'run-native',
        sessionId: 'coordinator',
        workspaceId: 'folder',
        connectorMode: 'native'
      }
    })
  } as unknown as PegolottiLogStore
  startPegolottiConnectorActivation('restaurant', logs, () => {}, receipt.resolve)
  return {
    receipt: await receipt.promise,
    active: await store.activeDelivery('connector-97850c1158aeaedb')
  }
}

it.each(['missing', 'unrestored', 'foreign-owner'] as const)(
  'rejects a new native cart candidate with %s restoration proof instead of accepting a read-only fallback',
  async (proof) => {
    const result = await activate(proof)
    expect(result.receipt).toMatchObject({ status: 'rejected', reason: 'recipe-failed' })
    expect(result.active).toBeNull()
  }
)

it('activates the new native candidate with its current account and restored cart receipt', async () => {
  const result = await activate('restored')
  expect(result.receipt, JSON.stringify(result.receipt)).toMatchObject({ status: 'activated' })
  expect(result.active).toMatchObject({
    dispatchId: 'ctx_0123456789ab',
    verifiedAccountKey: 'account-a'
  })
})
