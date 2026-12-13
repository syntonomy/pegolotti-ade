import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import {
  createOrcaSessionId,
  formatOrcaSessionAddress
} from '../../shared/agent-session/identity/orca-session-address'
import { closeTestStores, createStore, testState } from '../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { markUnreadFollowUpMail } from '../runtime/orchestration/db/dispatch-context/worker-follow-up-lineage'
import { continueUnreadWorkerMail } from '../runtime/rpc/methods/orchestration/messaging/settled-worker-follow-through'
import { planWorkerFollowUp } from '../runtime/rpc/methods/orchestration/messaging/worker-follow-up'
import { checkoutConnectorProtocol, connectorTaskId } from './connector-request-selection'

vi.mock('../runtime/rpc/methods/orchestration/messaging/worker-follow-up', () => ({
  planWorkerFollowUp: vi.fn(),
  startWorkerFollowUp: vi.fn()
}))

it.each([
  ['an unfinished connector request', 'Connecteur Pegolotti ADE https://supplier.example.com', 0],
  ['any other task', 'Inventaire du jour', 1]
])(
  'plans a generic follow-up for %s only when no request of its own retries it',
  async (_kind, marker, followUps) => {
    const root = await mkdtemp(join(tmpdir(), 'pegolotti-connector-follow-up-'))
    testState.dir = root
    const db = new OrchestrationDb(':memory:')
    const runtime = Object.assign(new OrcaRuntimeService(createStore()), {
      getOrchestrationDb: () => db
    })
    try {
      const coordinator = createOrcaSessionId(() => 'e7e51caf-e6a1-4ca7-a423-07d34ef4866d')
      const run = db.createRun({
        objective: 'Connecteurs',
        coordinatorHandle: null,
        coordinatorPaneKey: null,
        coordinatorOrcaSessionId: coordinator
      })
      const task = db.createTask({
        id: connectorTaskId(marker, run.id, checkoutConnectorProtocol),
        runId: run.id,
        spec: `${marker}\nFournisseur demandé Grossiste`
      })
      const { dispatch } = db.createStartingWorkerDispatch({
        taskId: task.id,
        creator: { kind: 'session', orcaSessionId: coordinator },
        maxDepth: 8,
        startOptions: { agent: 'codex' }
      })
      db.prepareStartingWorkerAuthority({
        dispatchId: dispatch.id,
        handle: 'term:connector-worker',
        paneKey: 'tab_worker:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        processIncarnation: 'connector-worker-fixture',
        worktreeId: 'folder:connectors',
        effects: [],
        setupState: 'not_configured'
      })
      db.markWorkerDispatchReady(dispatch.id)
      db.insertMessage({
        from: formatOrcaSessionAddress(coordinator),
        to: `dispatch:${dispatch.id}`,
        subject: 'Reprendre la recherche du catalogue',
        type: 'status',
        runId: run.id
      })
      db.settleWorkerReport({
        taskId: task.id,
        dispatchId: dispatch.id,
        outcome: 'failed',
        result: JSON.stringify({ provenance: 'worker_report', outcome: 'failed' })
      })
      markUnreadFollowUpMail(db, dispatch.id)

      continueUnreadWorkerMail(runtime, db, dispatch.id)

      expect(vi.mocked(planWorkerFollowUp).mock.calls).toEqual(
        followUps ? [[db, dispatch.id, 'status']] : []
      )
    } finally {
      vi.mocked(planWorkerFollowUp).mockClear()
      db.close()
      await closeTestStores()
      await rm(root, { recursive: true, force: true })
    }
  }
)
