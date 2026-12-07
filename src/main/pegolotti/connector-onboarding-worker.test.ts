import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import type { AgentSessionMutationEnvelope } from '../../shared/agent-session/agent-session-wire'
import { createTestParams } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-create.test-fixture'
import { createRestTestRig } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-rest-test-rig.test-fixture'
import { HOST_TEST_NOW } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { createStore, closeTestStores, testState } from '../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { structuredWorkerIdentities } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import '../runtime/rpc/dispatch/testing/unused-default-rpc-methods.test-fixture'
import {
  runtimeStub,
  setAgentLaunchRecordStore
} from '../runtime/rpc/methods/agent-launch/agent-launch.test-fixture'
import { provisionPegolottiMaintenanceCoordinator } from './maintenance-coordinator'
import { startConnectorTask } from './connector-onboarding-worker'

it('retries a connector whose agent could not start without replacing the saved task', async () => {
  vi.useFakeTimers({ now: HOST_TEST_NOW, toFake: ['Date'] })
  const rig = await createRestTestRig({ idleSweep: { intervalMs: 60_000 } })
  testState.dir = rig.root
  const store = createStore()
  const db = new OrchestrationDb(':memory:')
  const sessionId = createOrcaSessionId(() => 'c612c7a6-7393-480b-b951-7ecb94886376')
  const workspaceId = 'folder:connector-retry'
  const runtime = Object.assign(new OrcaRuntimeService(store), runtimeStub(), {
    getOrchestrationDb: () => db,
    cancelMessageWaiters: () => {},
    resolveStructuredAgentSessionCreateIntent: async (input: {
      envelope: AgentSessionMutationEnvelope
      worktree: string
    }) => ({
      envelope: input.envelope,
      location: {
        executionHostId: 'local',
        wslDistro: null,
        workspaceId: input.worktree.slice('id:'.length),
        workspaceKind: 'folder'
      },
      provider: 'codex',
      agent: 'codex',
      accountHome: { variable: 'CODEX_HOME', path: join(rig.root, 'codex-fixture') },
      options: { model: 'gpt-5.6-sol' },
      runtimeKind: 'native'
    })
  })
  try {
    setStructuredAgentSessionHost(rig.host)
    setAgentLaunchRecordStore(rig.store)
    expect(
      await rig.host.create(
        { callerKey: 'fixture' },
        createTestParams(
          undefined,
          {
            location: {
              executionHostId: 'local',
              wslDistro: null,
              workspaceId,
              workspaceKind: 'folder'
            }
          },
          sessionId
        )
      )
    ).toMatchObject({ ok: true })
    const coordinator = await provisionPegolottiMaintenanceCoordinator(runtime, {
      sessionId,
      workspaceId,
      connectorMode: 'native'
    })
    const task = db.createTask({
      id: 'task_123abcdef012',
      runId: coordinator.runId,
      spec: 'Connecteur Pegolotti ADE https://fournisseur.example.com\nFournisseur demandé Fournisseur de recette'
    })
    const initial = db.createStartingWorkerDispatch({
      taskId: task.id,
      creator: { kind: 'session', orcaSessionId: sessionId },
      maxDepth: 8,
      startOptions: { agent: 'codex' }
    })
    db.failWorkerStart(initial.dispatch.id, 'dispatch_input', 'AI sharing needs permission.')
    const result = await startConnectorTask(
      runtime,
      coordinator,
      { runId: coordinator.runId, taskId: task.id, status: 'failed' },
      'inconnue',
      () => true
    )
    expect(result).toMatchObject({
      agent: 'started',
      task: { taskId: 'task_123abcdef012', status: 'dispatched' }
    })
    expect(db.getDispatchContextById(initial.dispatch.id)).toMatchObject({ status: 'failed' })
  } finally {
    await rig.host.drainStatusWrites()
    setStructuredAgentSessionHost(null)
    setAgentLaunchRecordStore(null)
    await rig.dispose()
    db.close()
    await closeTestStores()
    structuredWorkerIdentities.clear()
    vi.useRealTimers()
  }
})
