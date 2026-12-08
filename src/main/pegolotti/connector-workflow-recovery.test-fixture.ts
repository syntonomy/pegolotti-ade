import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { closeTestStores, createStore, testState } from '../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { connectorTaskId, checkoutConnectorProtocol } from './connector-request-selection'
import { connectorRepairTaskId } from './connector-repair-task'
import { pegolottiConnectorIdForOrigin } from './connector-activation-record'
import type { ConnectorWorkflowRecoveryPorts } from './connector-workflow-recovery-contract'
import {
  readConnectorWorkflowRecord,
  saveConnectorWorkflowRecord
} from './connector-workflow-store'
const origin = 'https://grossiste.example.com'
export async function recoveryFixture(repair = false) {
  const directory = await mkdtemp(join(tmpdir(), 'pegolotti-workflow-recovery-'))
  testState.dir = directory
  const db = new OrchestrationDb(':memory:')
  const runtime = Object.assign(new OrcaRuntimeService(createStore()), {
    getOrchestrationDb: () => db
  })
  const sessionId = createOrcaSessionId(() => 'e7e51caf-e6a1-4ca7-a423-07d34ef4866d')
  const run = db.createRun({
    objective: 'Création des connecteurs Pegolotti',
    coordinatorHandle: null,
    coordinatorPaneKey: null,
    coordinatorOrcaSessionId: sessionId
  })
  const marker = `Connecteur Pegolotti ADE ${origin}`
  const supplierId = pegolottiConnectorIdForOrigin(origin)
  const incidentId = '729d11f2-4c65-400c-b018-c92fd4c74228'
  const task = db.createTask({
    id: repair
      ? connectorRepairTaskId(run.id, supplierId, incidentId)
      : connectorTaskId(marker, run.id, checkoutConnectorProtocol),
    runId: run.id,
    spec: `${marker}\nFournisseur demandé Grossiste${repair ? `\nRéparation du connecteur ${supplierId} ${incidentId} ctx_222222222222\nOpération catalogue` : ''}`
  })
  const coordinator = {
    sessionId,
    runId: run.id,
    workspaceId: 'folder:connectors',
    connectorMode: 'native' as const
  }
  const started = db.createStartingWorkerDispatch({
    taskId: task.id,
    creator: { kind: 'session', orcaSessionId: sessionId },
    maxDepth: 8,
    startOptions: { agent: 'codex' }
  })
  db.failWorkerStart(started.dispatch.id, 'agent_readiness', 'fixture failure')
  const store = {
    readWorkflow: (id: string, value: string) => readConnectorWorkflowRecord(directory, id, value),
    saveWorkflow: (record: Parameters<typeof saveConnectorWorkflowRecord>[1], revision: number) =>
      saveConnectorWorkflowRecord(directory, record, revision)
  }
  const ports: ConnectorWorkflowRecoveryPorts = {
    runtime,
    profileId: 'restaurant',
    store,
    current: () => true,
    readReceipt: () => null,
    prepare: async () => ({ state: 'ready', authenticated: false }),
    start: async (_targetCoordinator, target, previous, guard) => {
      guard()
      const next = db.createStartingWorkerDispatch({
        taskId: target.taskId,
        creator: { kind: 'session', orcaSessionId: sessionId },
        maxDepth: 8,
        retryOf: previous,
        startOptions: { agent: 'codex' }
      })
      db.prepareStartingWorkerAuthority({
        dispatchId: next.dispatch.id,
        handle: 'term:recovered-worker',
        paneKey: 'tab_worker:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        processIncarnation: 'recovery-fixture',
        worktreeId: coordinator.workspaceId,
        effects: [],
        setupState: 'not_configured'
      })
      db.markWorkerDispatchReady(next.dispatch.id)
    },
    publish() {}
  }
  return {
    db,
    task,
    coordinator,
    started,
    store,
    ports,
    directory,
    dispose: async () => {
      db.close()
      await closeTestStores()
      await rm(directory, { recursive: true, force: true })
    }
  }
}
