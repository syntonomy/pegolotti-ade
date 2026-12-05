import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import {
  HOST_TEST_NOW,
  HOST_TEST_THREAD
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../shared/agent-session/journal/agent-session-journal-types'
import { createTestParams } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-create.test-fixture'
import { createRestTestRig } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-rest-test-rig.test-fixture'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { readTestHostJournal } from '../native-chat/agent-session-journal/journal-observation.test-support'
import { createStore, closeTestStores, testState } from '../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import {
  mintStructuredWorkerHandle,
  mintStructuredWorkerPaneKey,
  structuredWorkerIdentities,
  structuredWorkerProcessIncarnation
} from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import { inspectSessionWorker } from '../runtime/rpc/methods/orchestration/worker/observation/session-worker-observation'
import { requestPegolottiConnector } from './connector-onboarding'
import { startConnectorTask } from './connector-onboarding-worker'

it('wakes the same persisted connector worker after restart and leaves its live execution alone', async () => {
  vi.useFakeTimers({ now: HOST_TEST_NOW, toFake: ['Date'] })
  const rig = await createRestTestRig({ idleSweep: { intervalMs: 60_000 } })
  let events: Parameters<typeof rig.adapter.acquire>[0]['events']
  const acquire = rig.adapter.acquire.getMockImplementation()
  if (!acquire) {
    throw new Error('The provider fixture must support acquisition.')
  }
  rig.adapter.acquire.mockImplementation(async (input) => {
    events = input.events
    return acquire(input)
  })
  testState.dir = rig.root
  const store = createStore()
  const file = join(rig.root, 'orchestration.db')
  let db = new OrchestrationDb(file)
  const openRuntime = () => {
    const runtime = new OrcaRuntimeService(store)
    runtime.setOrchestrationDb(db)
    vi.spyOn(runtime, 'ensureStructuredAgentSessionHost').mockResolvedValue(undefined)
    return runtime
  }
  let runtime = openRuntime()
  const coordinatorId = createOrcaSessionId(() => '3c1f6097-2e96-4337-8540-c2d4536846d6')
  const sessionId = createOrcaSessionId(() => '5ca04dde-a68e-421f-a613-22e8d708d57a')
  const workspaceId = 'folder:connector-recovery'
  const handle = mintStructuredWorkerHandle()
  try {
    setStructuredAgentSessionHost(rig.host)
    for (const id of [coordinatorId, sessionId]) {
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
            id
          )
        )
      ).toMatchObject({ ok: true })
    }
    await rig.host.showSessionTabs([coordinatorId, sessionId])
    const run = db.createRun({
      objective: 'Création des connecteurs Pegolotti',
      coordinatorHandle: null,
      coordinatorPaneKey: null,
      coordinatorOrcaSessionId: coordinatorId
    })
    const coordinator = {
      sessionId: coordinatorId,
      workspaceId,
      runId: run.id,
      connectorMode: 'native' as const
    }
    const requested = await requestPegolottiConnector(
      runtime,
      coordinator,
      { name: 'Fournisseur synthétique', portal: 'https://fournisseur.example.com' },
      'inconnue',
      () => false,
      undefined,
      undefined,
      { waitForPortal: true }
    )
    if (!('task' in requested)) {
      throw new Error('The connector task must exist.')
    }
    const { dispatch } = db.createStartingWorkerDispatch({
      taskId: requested.task.taskId,
      creator: { kind: 'session', orcaSessionId: coordinatorId },
      maxDepth: 8,
      startOptions: { agent: 'codex' }
    })
    db.prepareStartingWorkerAuthority({
      dispatchId: dispatch.id,
      handle,
      paneKey: mintStructuredWorkerPaneKey(sessionId),
      processIncarnation: structuredWorkerProcessIncarnation(sessionId),
      worktreeId: workspaceId,
      hostScope: JSON.stringify({ kind: 'local', hostId: 'local' }),
      terminalOwnership: 'created',
      effects: [],
      setupState: 'not_applicable'
    })
    db.markWorkerDispatchReady(dispatch.id)
    await rig.restart()
    setStructuredAgentSessionHost(rig.host)
    structuredWorkerIdentities.clear()
    db.close()
    db = new OrchestrationDb(file)
    runtime = openRuntime()
    const task = { ...requested.task, status: 'dispatched' as const }
    const resumed = await startConnectorTask(runtime, coordinator, task, 'inconnue', () => true)
    expect(resumed).toMatchObject({ agent: 'started', task: { dispatchId: dispatch.id } })
    await vi.waitFor(async () => {
      expect(await inspectSessionWorker(runtime, db, dispatch.id, handle)).toMatchObject({
        exact: true,
        addressable: true,
        status: 'live'
      })
    })
    const accepted = await vi.waitFor(async () => {
      const { submissions } = await readTestHostJournal(rig.host, sessionId)
      expect(submissions).toMatchObject([{ dispatchState: 'accepted' }])
      return submissions
    })
    if (!events) {
      throw new Error('The restored provider must have its event stream.')
    }
    const identity = {
      provider: 'codex' as const,
      threadId: HOST_TEST_THREAD,
      turnId: 'recovery-turn',
      ordinal: 10
    }
    await events.appendItem(
      identity,
      { kind: 'turn', turnId: 'recovery-turn', state: 'running' },
      { turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
    await rig.host.flushStreamedEvents(sessionId)
    await startConnectorTask(runtime, coordinator, task, 'inconnue', () => true)
    expect((await readTestHostJournal(rig.host, sessionId)).submissions).toEqual(accepted)
    await events.appendItem(
      identity,
      { kind: 'turn', turnId: 'recovery-turn', state: 'completed', outcome: 'success' },
      { turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
    await rig.host.flushStreamedEvents(sessionId)
    await startConnectorTask(runtime, coordinator, task, 'inconnue', () => true)
    await vi.waitFor(async () => {
      expect((await readTestHostJournal(rig.host, sessionId)).submissions).toMatchObject([
        { dispatchState: 'accepted' },
        { dispatchState: 'accepted' }
      ])
    })
    expect(db.getDispatchContext(task.taskId)?.id).toBe(dispatch.id)
  } finally {
    await rig.host.drainStatusWrites()
    await rig.dispose()
    setStructuredAgentSessionHost(null)
    db.close()
    await closeTestStores()
    structuredWorkerIdentities.clear()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})
