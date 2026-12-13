import { expect, it, vi } from 'vitest'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { SessionWorkerObservation } from '../runtime/rpc/methods/orchestration/worker/observation/session-worker-observation'
import { agentSessionRecordFixture } from '../native-chat/testing/agent-session-record-test-fixture'
import { recoveryFixture } from './connector-workflow-recovery.test-fixture'
import { observeConnectorRecoveryWorker } from './connector-workflow-recovery-worker'

const native = vi.hoisted(() => {
  const observation: SessionWorkerObservation = {
    terminal: null,
    terminalHandle: null,
    exact: true,
    status: 'exited',
    addressable: true
  }
  const identity = {
    handle: 'structworker_fixture',
    sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    worktreeId: 'folder:connectors'
  }
  const records = new Map<string, AgentSessionRecord>()
  const host = {
    deps: {
      store: {
        getRecord: (id: string) => records.get(id),
        listConversations: () => []
      }
    },
    currentWorkAtRest: async () => ({
      working: () => false,
      owesAnySend: () => false,
      hasActionablePrompt: () => false,
      allowsObservation: () => true,
      publishedLatestTurn: () => null
    })
  }
  return { observation, identity, records, host }
})
vi.mock('../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => native.host
}))
vi.mock(
  '../runtime/rpc/methods/orchestration/structured-workers/orchestration-structured-worker-lifecycle',
  () => ({
    resolveStructuredWorkerForDispatch: () => native.identity
  })
)
vi.mock(
  '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-authority',
  () => ({
    resolveStructuredWorkerAuthority: () => ({ running: { sessionId: native.identity.sessionId } })
  })
)
vi.mock(
  '../runtime/rpc/methods/orchestration/worker/observation/session-worker-observation',
  () => ({
    inspectSessionWorker: async () => native.observation
  })
)

it('resumes the same addressable worker after a proven clean process exit, while uncertain leases stay unknown', async () => {
  const fixture = await recoveryFixture()
  try {
    const { db, task, coordinator, started, ports } = fixture
    const next = db.createStartingWorkerDispatch({
      taskId: task.id,
      creator: { kind: 'session', orcaSessionId: coordinator.sessionId },
      maxDepth: 8,
      retryOf: started.dispatch.id,
      startOptions: { agent: 'codex' }
    })
    db.prepareStartingWorkerAuthority({
      dispatchId: next.dispatch.id,
      handle: native.identity.handle,
      paneKey: 'tab_worker:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      processIncarnation: 'structured:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      worktreeId: coordinator.workspaceId,
      effects: [],
      setupState: 'not_configured'
    })
    db.markWorkerDispatchReady(next.dispatch.id)
    const record = agentSessionRecordFixture({
      sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      provider: 'codex',
      location: { workspaceId: 'folder:connectors' }
    })
    record.lease.deathEvidence = {
      kind: 'exit-observed',
      detail: 'normal-runtime-exit',
      observedAt: 100,
      ownerFence: 1
    }
    native.records.set(record.sessionId, record)
    const input = {
      runtime: ports.runtime,
      coordinator,
      dispatch: db.getDispatchContext(task.id)!,
      origin: 'https://grossiste.example.com',
      assertCurrent() {}
    }
    expect(await observeConnectorRecoveryWorker(input)).toMatchObject({
      state: 'idle',
      owner: {
        dispatchId: next.dispatch.id,
        sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        fence: 1
      }
    })
    db.createQuestion({
      runId: coordinator.runId,
      dispatchId: next.dispatch.id,
      askerHandle: native.identity.handle,
      question: 'Which native reader should be corrected?'
    })
    expect(await observeConnectorRecoveryWorker(input)).toMatchObject({
      state: 'waiting-user',
      waitReason: 'coordinator'
    })
    db.closeQuestionsForDispatch(next.dispatch.id)
    expect((await observeConnectorRecoveryWorker(input)).state).toBe('idle')
    for (const change of [
      { reservedSpawnToken: 'pending-reservation' },
      { handoffOperationId: 'pending-handoff' },
      { unreconciled: true },
      { claimStatus: 'conflicted' as const },
      { deathEvidence: null }
    ]) {
      native.records.set(record.sessionId, { ...record, lease: { ...record.lease, ...change } })
      expect((await observeConnectorRecoveryWorker(input)).state).toBe('unknown')
    }
    native.records.set(record.sessionId, record)
    native.observation.status = 'unverifiable'
    expect((await observeConnectorRecoveryWorker(input)).state).toBe('unknown')
    expect(db.getDispatchContext(task.id)?.id).toBe(next.dispatch.id)
  } finally {
    native.records.clear()
    native.observation.status = 'exited'
    await fixture.dispose()
  }
})
