import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { closeTestStores, createStore, testState } from '../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import {
  mintStructuredWorkerHandle,
  mintStructuredWorkerPaneKey,
  structuredWorkerIdentities,
  structuredWorkerProcessIncarnation
} from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import {
  connectorTaskId,
  checkoutConnectorProtocol
} from '../pegolotti/connector-request-selection'
import { PegolottiConnectorActivationStore } from '../pegolotti/connector-activation-store'
import { newConnectorWorkflow } from '../pegolotti/connector-workflow-plan'
import { pegolottiConnectorCancellationSpec } from '../pegolotti/connector-request-cancellation'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import { pegolottiCodexConnectorWorkerOrigin } from './pegolotti-codex-connector-worker-origin'
import { readConnectorWorkerGuide } from './pegolotti-codex-connector-workflow'

const fixture = vi.hoisted<{
  runtime?: OrcaRuntimeService
  record: ReturnType<typeof agentSessionRecordFixture> | null
  coordinator?: { runId: string; sessionId: string; connectorMode: 'native' }
  store?: PegolottiConnectorActivationStore
}>(() => ({ record: null }))
vi.mock('./main-process-state', () => ({
  mainProcessState: {
    get runtime() {
      return fixture.runtime
    },
    activeOrcaProfile: { profile: { id: 'restaurant' } }
  }
}))
vi.mock('../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => host
}))
vi.mock('./pegolotti-connector-coordinator-snapshot', () => ({
  readPegolottiCoordinatorSnapshot: async () => ({
    coordinators: [fixture.coordinator],
    isCurrent: () => true
  })
}))
vi.mock('./pegolotti-connector-activation', () => ({
  pegolottiConnectorStoreForProfile: () => fixture.store
}))
const host = {
  deps: {
    store: {
      getRecord: () => fixture.record,
      getConversation: () => fixture.record,
      listConversations: () => (fixture.record ? [fixture.record] : [])
    }
  }
}
const getLogs = vi.fn<() => PegolottiLogStore>()
const portal = 'https://supplier.example.com'
const sessionId = createOrcaSessionId(() => 'c0c6b88f-ab92-4842-afc0-812c7806719a')
const coordinatorId = createOrcaSessionId(() => 'e7e51caf-e6a1-4ca7-a423-07d34ef4866d')
const workspaceId = 'folder:connectors'
const origin = { sessionId, workspaceId, fence: 7 }

async function setup() {
  const directory = await mkdtemp(join(tmpdir(), 'pegolotti-completed-worker-'))
  testState.dir = directory
  const db = new OrchestrationDb(':memory:')
  const runtime = Object.assign(new OrcaRuntimeService(createStore()), {
    getOrchestrationDb: () => db
  })
  fixture.runtime = runtime
  fixture.store = new PegolottiConnectorActivationStore(directory)
  const run = db.createRun({
    objective: 'Créer le connecteur',
    coordinatorHandle: null,
    coordinatorPaneKey: null,
    coordinatorOrcaSessionId: coordinatorId
  })
  fixture.coordinator = { runId: run.id, sessionId: coordinatorId, connectorMode: 'native' }
  fixture.record = agentSessionRecordFixture(
    agentSessionLeaseFixture({ sessionId, runtimeFence: 7 })
  )
  fixture.record.provider = 'codex'
  fixture.record.location.workspaceKind = 'folder'
  fixture.record.location.workspaceId = workspaceId
  const identity = structuredWorkerIdentities.register({
    handle: mintStructuredWorkerHandle(),
    sessionId,
    agent: 'codex',
    paneKey: mintStructuredWorkerPaneKey(sessionId),
    processIncarnation: structuredWorkerProcessIncarnation(sessionId),
    worktreeId: workspaceId,
    hostScope: { kind: 'local', hostId: 'local' }
  })
  const marker = `Connecteur Pegolotti ADE ${portal}`
  const task = db.createTask({
    id: connectorTaskId(marker, run.id, checkoutConnectorProtocol),
    runId: run.id,
    spec: `${marker}\nFournisseur demandé Grossiste`
  })
  const start = (taskId: string, followUpOf?: string, creator = coordinatorId) => {
    const { dispatch } = db.createStartingWorkerDispatch({
      taskId,
      creator: { kind: 'session', orcaSessionId: creator },
      maxDepth: 8,
      startOptions: { agent: 'codex' },
      ...(followUpOf && { followUpOf })
    })
    db.prepareStartingWorkerAuthority({
      dispatchId: dispatch.id,
      handle: identity.handle,
      paneKey: identity.paneKey,
      processIncarnation: identity.processIncarnation,
      worktreeId: workspaceId,
      effects: [],
      setupState: 'not_configured'
    })
    db.markWorkerDispatchReady(dispatch.id)
    return dispatch
  }
  const root = start(task.id)
  const settle = (
    dispatch: typeof root,
    outcome: 'succeeded' | 'failed' = 'succeeded',
    provenance = 'worker_report'
  ) =>
    db.settleWorkerReport({
      taskId: dispatch.task_id,
      dispatchId: dispatch.id,
      outcome,
      result: JSON.stringify({ provenance, outcome, reportedBy: identity.handle })
    })
  settle(root)
  fixture.store.complete(
    { taskId: task.id, dispatchId: root.id, commit: 'a'.repeat(40) },
    {
      version: 1,
      name: 'Grossiste',
      origin: portal,
      loginPath: '/login',
      routes: {
        account: '/account',
        catalogue: '/products',
        invoices: '/invoices',
        invoicePdf: '/invoice.pdf',
        orders: '/orders',
        cart: '/cart',
        cartMutation: '/cart'
      },
      orderSource: 'portal'
    }
  )
  const mail = (followUpOf?: string, creator = coordinatorId) =>
    start(
      db.createTask({ runId: run.id, spec: 'New messages\nRead the new messages.' }).id,
      followUpOf,
      creator
    )
  return {
    db,
    runtime,
    task,
    root,
    mail,
    settle,
    dispose: async () => {
      structuredWorkerIdentities.forget(identity.handle)
      db.close()
      await closeTestStores()
      await rm(directory, { recursive: true, force: true })
    }
  }
}

afterEach(() => {
  fixture.runtime = undefined
  fixture.record = null
})

it.each(['completed', 'failed'] as const)(
  'retains read authority through a %s follow-up without rebinding the completed workflow',
  async (outcome) => {
    const active = await setup()
    try {
      const previous = active.mail(active.root.id)
      active.settle(previous, outcome === 'failed' ? 'failed' : 'succeeded')
      const followUp = active.mail(previous.id)
      const scope = (await pegolottiCodexConnectorWorkerOrigin(active.runtime, getLogs, origin, {
        allowCompleted: true
      }))!
      expect(scope.request).toMatchObject({ taskId: active.task.id, status: 'completed' })
      expect(scope.dispatchId).toBe(active.root.id)
      expect(scope.isCurrent()).toBe(true)
      expect(
        await pegolottiCodexConnectorWorkerOrigin(active.runtime, getLogs, origin)
      ).toBeUndefined()
      const record = newConnectorWorkflow(active.task.id, portal, {
        dispatchId: active.root.id,
        sessionId,
        fence: 6
      })
      record.portal = {
        owner: record.owner,
        manifestDigest: 'a'.repeat(64),
        accountFingerprint: 'b'.repeat(64),
        verifiedAt: 1,
        cartRestored: true
      }
      fixture.store!.saveWorkflow(record, 0)
      const guide = await readConnectorWorkerGuide(scope, origin, 'decouvrir', true)
      expect(guide.lectureSeule).toBe(true)
      expect(fixture.store!.readWorkflow(active.task.id, portal)).toMatchObject({
        revision: 1,
        owner: { fence: 6 },
        portal: { verifiedAt: 1, cartRestored: true }
      })
      expect(fixture.store!.read(active.root.id)).toMatchObject({
        status: 'activated',
        commit: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
      })
      active.settle(followUp)
      active.mail(followUp.id)
      expect(scope.isCurrent()).toBe(false)
      const next = await pegolottiCodexConnectorWorkerOrigin(active.runtime, getLogs, origin, {
        allowCompleted: true
      })
      expect(next?.request.taskId).toBe(active.task.id)
      expect(next?.isCurrent()).toBe(true)
      fixture.record!.lease.runtimeFence = 8
      expect(next?.isCurrent()).toBe(false)
    } finally {
      await active.dispose()
    }
  }
)

it.each(['cancelled', 'manual-failure', 'failed-head', 'archived'] as const)(
  'refuses a %s failed follow-up lineage',
  async (kind) => {
    const active = await setup()
    try {
      const previous = active.mail(active.root.id)
      active.settle(previous, 'failed', kind === 'manual-failure' ? 'manual' : 'worker_report')
      if (kind === 'cancelled') {
        const task = active.db.getTask(previous.task_id)!
        active.db.updateTaskSpec(task.id, pegolottiConnectorCancellationSpec(task.spec, true), {
          runId: task.run_id,
          spec: task.spec
        })
      }
      if (kind === 'archived') {
        fixture.store!.archiveOrigin(portal, {
          revision: 0,
          dispatchId: active.root.id,
          commit: 'a'.repeat(40)
        })
      }
      if (kind !== 'failed-head') {
        active.mail(previous.id)
      }
      expect(
        await pegolottiCodexConnectorWorkerOrigin(active.runtime, getLogs, origin, {
          allowCompleted: true
        })
      ).toBeUndefined()
    } finally {
      await active.dispose()
    }
  }
)

it.each(['unrelated', 'different-coordinator'])(
  'refuses a %s task on the same worker',
  async (kind) => {
    const active = await setup()
    try {
      active.mail(
        kind === 'unrelated' ? undefined : active.root.id,
        kind === 'different-coordinator'
          ? createOrcaSessionId(() => 'e93bc4b9-d4a0-4b07-a251-4af3c64b9bfe')
          : coordinatorId
      )
      expect(
        await pegolottiCodexConnectorWorkerOrigin(active.runtime, getLogs, origin, {
          allowCompleted: true
        })
      ).toBeUndefined()
    } finally {
      await active.dispose()
    }
  }
)
