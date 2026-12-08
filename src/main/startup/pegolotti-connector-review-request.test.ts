import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import type { PegolottiConnectorRequestResult } from '../../shared/pegolotti-connector-checklist'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { PegolottiLogStore } from '../pegolotti/pegolotti-logs'
import type { PegolottiLogStore as RemoteLogs } from '../pegolotti/database-worker/pegolotti-logs-client'
import type * as connectorWorker from '../pegolotti/connector-onboarding-worker'
import { requestPegolottiConnectorReview } from './pegolotti-connector-review-request'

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
  allowed: boolean
  afterSharing: () => void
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
  allowed: true,
  afterSharing: () => {},
  db: null,
  coordinator: {
    sessionId: '',
    runId: '',
    workspaceId: 'folder:connectors',
    connectorMode: 'native'
  }
}))
vi.mock('electron', () => ({ app: { getVersion: () => '1.0.0' } }))
vi.mock('./main-process-state', () => ({ mainProcessState: ports.state }))
vi.mock('./pegolotti-connector-activation', () => ({
  pegolottiConnectorDirectoryForProfile: () => '/fixture/restaurant',
  pegolottiConnectorStoreForProfile: () => ({
    revision: () => ports.revision,
    activeDelivery: async () => ({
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

let root: string
let journal: PegolottiLogStore
let runtime: OrcaRuntimeService
const input = {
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
  ports.revision = 0
  ports.allowed = true
  ports.afterSharing = () => {}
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

function logs(): RemoteLogs {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Awaiting these real synchronous journal methods exercises the same typed database port without a worker process.
  return journal as unknown as RemoteLogs
}

it('keeps the user reason durable, joins an active repair and admits a new review after it finishes', async () => {
  const first = await requestPegolottiConnectorReview(runtime, input, logs, () => true)
  if (!('task' in first)) {
    throw new Error('Missing native task')
  }
  const incident = journal.list({ operation: 'catalogue' }).items[0]!
  expect(new PegolottiLogStore(root, '1.0.0').get(incident.id)).toMatchObject({
    code: 'incompatible-response',
    httpStatus: null,
    connectorReview: {
      source: 'user',
      reason: 'Extraire les prix livraison et retrait publiés sur chaque fiche.',
      replacesDispatchId: 'ctx_111111111111'
    }
  })
  expect(await requestPegolottiConnectorReview(runtime, input, logs, () => true)).toMatchObject({
    task: { taskId: first.task.taskId, status: 'dispatched' }
  })
  expect(journal.get(incident.id)?.connectorReview?.id).toBe(incident.connectorReview?.id)
  ports.db!.updateTaskStatus(first.task.taskId, 'completed')
  const next = await requestPegolottiConnectorReview(runtime, input, logs, () => true)
  if (!('task' in next)) {
    throw new Error('Missing new native task')
  }
  expect(next.task.taskId).not.toBe(first.task.taskId)
  expect(ports.db!.getTask(first.task.taskId)?.status).toBe('completed')
})

it('refuses another profile, missing sharing and a delivery replaced during authorization', async () => {
  await expect(
    requestPegolottiConnectorReview(runtime, { ...input, profileId: 'other' }, logs, () => true)
  ).rejects.toThrow()
  ports.allowed = false
  await expect(requestPegolottiConnectorReview(runtime, input, logs, () => true)).rejects.toThrow()
  ports.allowed = true
  ports.afterSharing = () => {
    ports.activeDispatch = 'ctx_222222222222'
    ports.revision++
  }
  await expect(requestPegolottiConnectorReview(runtime, input, logs, () => true)).rejects.toThrow()
  expect(journal.list({}).items).toEqual([])
  expect(ports.db!.listTasks({ runId: ports.coordinator.runId })).toEqual([])
})
