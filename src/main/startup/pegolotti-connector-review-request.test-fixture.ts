import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, vi } from 'vitest'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import type { PegolottiConnectorRequestResult } from '../../shared/pegolotti-connector-checklist'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { PegolottiLogStore } from '../pegolotti/pegolotti-logs'
import type { PegolottiLogStore as RemoteLogs } from '../pegolotti/database-worker/pegolotti-logs-client'
import type * as connectorWorker from '../pegolotti/connector-onboarding-worker'
import type { ConnectorWorkflowRecoveryOutcome } from '../pegolotti/connector-workflow-recovery-contract'

const ports = vi.hoisted<{
  state: {
    runtime: unknown
    activeOrcaProfile: { profile: { id: string } }
    store: {
      isPegolottiDesktopProfile: () => boolean
      getSettings: () => { pegolottiExpertMode: boolean }
    }
  }
  activeDispatch: string
  version: number
  revision: number
  catalogueStatus: string
  allowed: boolean
  afterSharing: () => void
  recoveryOutcome: ConnectorWorkflowRecoveryOutcome
  db: OrchestrationDb | null
  coordinator: { sessionId: string; runId: string; workspaceId: string; connectorMode: 'native' }
}>(() => ({
  state: {
    runtime: null,
    activeOrcaProfile: { profile: { id: 'restaurant' } },
    store: {
      isPegolottiDesktopProfile: () => true,
      getSettings: () => ({ pegolottiExpertMode: false })
    }
  },
  activeDispatch: 'ctx_111111111111',
  version: 1,
  revision: 0,
  catalogueStatus: 'complete',
  allowed: true,
  afterSharing: () => {},
  recoveryOutcome: 'resumed',
  db: null,
  coordinator: {
    sessionId: '',
    runId: '',
    workspaceId: 'folder:connectors',
    connectorMode: 'native'
  }
}))
export function connectorReviewTestPorts() {
  return ports
}
vi.mock('electron', () => ({ app: { getVersion: () => '1.0.0' } }))
vi.mock('./main-process-state', () => ({ mainProcessState: ports.state }))
vi.mock('./pegolotti-connector-activation', () => ({
  readPegolottiConnectorActivation: async () => ({
    status: 'activated',
    supplierId: 'connector-97850c1158aeaedb',
    commit: `sha256:${'a'.repeat(64)}`
  }),
  pegolottiConnectorDirectoryForProfile: () => '/fixture/restaurant',
  pegolottiConnectorStoreForProfile: () => ({
    revision: () => ports.revision,
    activeDelivery: async () => ({
      id: 'connector-97850c1158aeaedb',
      commit: `sha256:${'a'.repeat(64)}`,
      dispatchId: ports.activeDispatch,
      manifest: {
        version: ports.version,
        name: 'Grossiste',
        origin: 'https://grossiste.example.com'
      }
    })
  }),
  refreshPegolottiConnectorActivation: () => {}
}))
const localService = {
  commerce: {
    state: async () => ({
      status: ports.catalogueStatus,
      runId: '12345678-1234-4234-8234-123456789012',
      updatedAt: '2026-12-08T12:00:00Z'
    }),
    list: async () => ({
      state: await localService.commerce.state(),
      total: 1,
      products: [{ id: 'sauce', reference: 'sau41' }]
    })
  },
  supplierRecords: async () => ({
    view: 'suppliers',
    suppliers: [
      { id: 'connector-97850c1158aeaedb', status: 'done', lastSyncedAt: '2026-12-08T12:00:00Z' }
    ],
    overview: []
  }),
  supportsSupplierOrderPortal: () => false
}
vi.mock('./pegolotti-profile-service', () => ({
  getPegolottiServiceForProfile: () => localService
}))
vi.mock('./pegolotti-connector-coordinator-snapshot', () => ({
  readPegolottiCoordinatorSnapshot: async () => {
    const revision = ports.revision
    return { coordinators: [ports.coordinator], isCurrent: () => revision === ports.revision }
  }
}))
vi.mock('../pegolotti/connector-ai-sharing', () => ({
  readPegolottiConnectorSharingRequirement: async () => {
    ports.afterSharing()
    return ports.allowed ? null : { profileId: 'restaurant' }
  }
}))
vi.mock('../pegolotti/connector-authoring-coordinator', () => ({
  preparePegolottiConnectorCoordinator: () => {
    throw new Error('The existing native coordinator must be reused.')
  }
}))
vi.mock('../pegolotti/incident-orchestration', () => ({
  queuePegolottiMaintenanceTask: async (
    _runtime: unknown,
    _coordinator: unknown,
    request: { id: string; spec: string },
    current: () => void
  ) => {
    current()
    const task = ports.db!.createTask({
      id: request.id,
      runId: ports.coordinator.runId,
      spec: request.spec
    })
    return { taskId: task.id, runId: task.run_id, status: task.status }
  }
}))
vi.mock('../pegolotti/connector-onboarding-worker', async (importOriginal) => ({
  ...(await importOriginal<typeof connectorWorker>()),
  connectorDiscoveryInstructions: () => '',
  startConnectorTask: async (
    _runtime: unknown,
    _coordinator: unknown,
    task: { taskId: string; runId: string; status: 'ready' | 'dispatched' }
  ): Promise<PegolottiConnectorRequestResult> => {
    if (!ports.db!.getDispatchContext(task.taskId)) {
      ports.db!.createDispatchContext({
        taskId: task.taskId,
        assigneeHandle: 'fixture-review-worker',
        creator: {
          kind: 'session',
          orcaSessionId: createOrcaSessionId(() => ports.coordinator.sessionId)
        },
        maxDepth: 8
      })
    }
    ports.db!.updateTaskStatus(task.taskId, 'dispatched')
    return { task: { ...task, status: 'dispatched' }, agent: 'started' }
  }
}))
vi.mock('./pegolotti-incident-dispatch', () => ({ publishPegolottiLogs: () => {} }))
vi.mock('./pegolotti-connector-workflow-recovery', () => ({
  resumeConnectorWorkflowRecovery: async (
    _runtime: unknown,
    _profileId: string,
    _logs: unknown,
    _coordinator: unknown,
    taskId: string,
    assertCurrent: () => void
  ) => {
    assertCurrent()
    if (ports.recoveryOutcome === 'resumed') {
      const previous = ports.db!.getDispatchContext(taskId)!
      const started = ports.db!.createStartingWorkerDispatch({
        taskId,
        creator: {
          kind: 'session',
          orcaSessionId: createOrcaSessionId(() => ports.coordinator.sessionId)
        },
        maxDepth: 8,
        retryOf: previous.id,
        startOptions: { agent: 'codex' }
      })
      ports.db!.prepareStartingWorkerAuthority({
        dispatchId: started.dispatch.id,
        handle: 'term:recovered-worker',
        paneKey: 'tab_worker:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        processIncarnation: 'review-recovery-fixture',
        worktreeId: ports.coordinator.workspaceId,
        effects: [],
        setupState: 'not_configured'
      })
      ports.db!.markWorkerDispatchReady(started.dispatch.id)
    }
    return ports.recoveryOutcome
  }
}))

export let root: string
export let journal: PegolottiLogStore
export let runtime: OrcaRuntimeService
export const input = {
  profileId: 'restaurant',
  supplierId: 'connector-97850c1158aeaedb',
  reason: 'Extraire les prix livraison et retrait publiés sur chaque fiche.'
} as const
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pegolotti-connector-review-'))
  ports.db = new OrchestrationDb(':memory:')
  const sessionId = createOrcaSessionId(() => '2c1de3f7-faa5-4659-8808-93a294ff9c18')
  const run = ports.db.createRun({
    objective: 'Connecteurs',
    coordinatorHandle: null,
    coordinatorPaneKey: null,
    coordinatorOrcaSessionId: sessionId
  })
  ports.coordinator.sessionId = sessionId
  ports.coordinator.runId = run.id
  ports.activeDispatch = 'ctx_111111111111'
  ports.version = 1
  ports.catalogueStatus = 'complete'
  ports.revision = 0
  ports.allowed = true
  ports.afterSharing = () => {}
  ports.recoveryOutcome = 'resumed'
  ports.state.activeOrcaProfile = { profile: { id: 'restaurant' } }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Native admission and worker launch are isolated above; this test owns the real task database.
  runtime = { getOrchestrationDb: () => ports.db! } as OrcaRuntimeService
  ports.state.runtime = runtime
  journal = new PegolottiLogStore(root, '1.0.0')
})
afterEach(async () => {
  ports.db?.close()
  await rm(root, { recursive: true, force: true })
})

export function logs(): RemoteLogs {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Awaiting these real synchronous journal methods exercises the same typed database port without a worker process.
  return journal as unknown as RemoteLogs
}
