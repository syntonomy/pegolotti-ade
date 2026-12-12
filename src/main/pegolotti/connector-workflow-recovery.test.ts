import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentSessionHistoryResult } from '../../shared/agent-session/agent-session-wire'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { connectorTaskId, checkoutConnectorProtocol } from './connector-request-selection'
import { pegolottiConnectorCancellationSpec } from './connector-request-cancellation'
import {
  CONNECTOR_PROGRAM_AUTHORING_EXAMPLE,
  CONNECTOR_PROGRAM_TEST_EXAMPLE
} from './connector-program-authoring'
import { connectorProgramTestSchema } from './connector-program-recipe'
import { readConnectorLegacyDraft } from './connector-workflow-legacy-draft'
import {
  connectorWorkflowStep,
  newConnectorWorkflow,
  readConnectorWorkflowSummary
} from './connector-workflow-plan'
import {
  connectorRecoveryDecision,
  reserveConnectorRecovery
} from './connector-workflow-recovery-policy'
import { recoverConnectorWorkflowTask } from './connector-workflow-recovery-task'
import { latestConnectorWorkflowRequests } from './connector-workflow-recovery'
import { recoveryFixture } from './connector-workflow-recovery.test-fixture'

const fixtureNow = 1_800_000_000_000
beforeEach(() => {
  vi.useFakeTimers({ now: fixtureNow, toFake: ['Date'] })
})
afterEach(() => vi.useRealTimers())

const origin = 'https://grossiste.example.com'
const owner = { dispatchId: 'ctx_111111111111', sessionId: 'old-worker', fence: 7 }
const blob = JSON.stringify(CONNECTOR_PROGRAM_AUTHORING_EXAMPLE)
const tests = [connectorProgramTestSchema.parse(CONNECTOR_PROGRAM_TEST_EXAMPLE)]

it('resumes an ordinary failed repair through its own ordered workflow', async () => {
  const fixture = await recoveryFixture(true)
  try {
    const { task, coordinator, started, store, ports, db } = fixture
    expect(latestConnectorWorkflowRequests(ports.runtime, [coordinator]).get(origin)?.task.id).toBe(
      task.id
    )
    const outcome = await recoverConnectorWorkflowTask({
      ...ports,
      coordinator,
      taskId: task.id,
      origin,
      prepare: async () => ({ state: 'ready', authenticated: true }),
      observe: async (dispatch) =>
        dispatch.id === started.dispatch.id
          ? {
              state: 'settled',
              key: 'repair-failed',
              owner: { ...owner, dispatchId: dispatch.id },
              legacyDraft: async () => ({
                manifest: blob,
                tests,
                failure: { phase: 'recette-fictive', code: 'catalogue-timeout' }
              })
            }
          : {
              state: 'working',
              key: 'repair-resumed',
              owner: { dispatchId: dispatch.id, sessionId: 'new-worker', fence: 8 }
            }
    })
    expect(outcome).toBe('resumed')
    expect(db.getTask(task.id)?.status).toBe('dispatched')
    expect(store.readWorkflow(task.id, origin)?.draft?.manifest).toBe(blob)
  } finally {
    await fixture.dispose()
  }
})

it('reminds the coordinator once, then hands an unanswered worker question to the owner', async () => {
  const fixture = await recoveryFixture()
  try {
    const { db, task, coordinator, started, store, ports } = fixture
    db.createQuestion({
      runId: coordinator.runId,
      dispatchId: started.dispatch.id,
      askerHandle: 'worker',
      question: 'Quel compte client utiliser pour HFS ?'
    })
    const at = (minutes: number) =>
      recoverConnectorWorkflowTask({
        ...ports,
        coordinator,
        taskId: task.id,
        origin,
        now: () => fixtureNow + minutes * 60_000,
        observe: async (dispatch) => ({
          state: 'waiting-user',
          waitReason: 'coordinator',
          key: 'question-pending',
          owner: { ...owner, dispatchId: dispatch.id }
        })
      })
    const reminders = () =>
      db
        .getAllMessages(`run:${coordinator.runId}`)
        .filter((message) => message.type === 'escalation')
    await at(0)
    expect(store.readWorkflow(task.id, origin)?.recovery?.code).toBe('coordinator-answer-pending')
    expect(reminders()).toHaveLength(0)
    await at(11)
    await at(12)
    expect(reminders()).toHaveLength(1)
    expect(reminders()[0].body).toContain('Quel compte client utiliser pour HFS ?')
    await at(27)
    const record = store.readWorkflow(task.id, origin)!
    expect(record.recovery).toMatchObject({
      state: 'waiting-user',
      code: 'agent-question-unanswered'
    })
    expect(readConnectorWorkflowSummary(record).pendingQuestion?.text).toBe(
      'Quel compte client utiliser pour HFS ?'
    )
    expect(reminders()).toHaveLength(1)
  } finally {
    await fixture.dispose()
  }
})

function nativePage(
  items: AgentJournalRenderItem[],
  sessionId = 'old-worker'
): AgentSessionHistoryResult {
  const cursor = { epoch: 'fixture-journal', sequence: 10 }
  return {
    ok: true,
    page: {
      sessionId,
      epoch: cursor.epoch,
      direction: 'tail',
      items,
      removedItemIds: [],
      submissions: [],
      window: { oldest: cursor, newest: cursor, nextCursor: cursor },
      hasOlder: false,
      hasNewer: false
    }
  }
}

function tested(
  itemId: string,
  sequence: number,
  observedAt: number,
  manifest = blob
): AgentJournalRenderItem {
  return {
    itemId,
    revision: 1,
    sequence,
    observedAt,
    body: {
      kind: 'tool-call',
      name: 'tester_manifeste_connecteur',
      state: 'completed',
      input: { manifeste: manifest, tests },
      output: {
        head: '{"code":"recipe-failed","diagnostic":{"code":"catalogue-timeout"}}',
        byteLength: 65,
        digest: 'fictional-output',
        truncated: false
      }
    }
  }
}

it('recovers only the own-attempt draft and tests from native history without promoting test results', async () => {
  const draft = await readConnectorLegacyDraft({
    sessionId: 'old-worker',
    origin,
    startedAt: 100,
    completedAt: 200,
    history: async () =>
      nativePage([
        tested('before-request', 1, 99),
        tested('own-candidate', 2, 150),
        { ...tested('subagent-candidate', 3, 160, '{}'), agentId: 'other-agent' },
        tested('later-unrelated-task', 4, 201, '{}')
      ]),
    assertCurrent() {}
  })
  expect(draft).toEqual({
    manifest: blob,
    tests,
    failure: { code: 'catalogue-timeout', phase: 'recette-fictive' }
  })
  expect(
    await readConnectorLegacyDraft({
      sessionId: 'old-worker',
      origin,
      startedAt: 100,
      completedAt: 200,
      history: async () => nativePage([tested('wrong-history', 2, 150)], 'another-worker'),
      assertCurrent() {}
    })
  ).toBeUndefined()
})

it('stops automatic recovery for uncertain restoration or authority and enforces both persisted budgets', () => {
  const record = newConnectorWorkflow('task_111111111111', origin, owner)
  Object.assign(connectorWorkflowStep(record, 'recette-fictive'), {
    state: 'needs-fix',
    diagnosticCode: 'catalogue-timeout'
  })
  expect(
    connectorRecoveryDecision(record, { state: 'unknown', key: 'uncertain-worker' }, 100)
  ).toBe('waiting-user')
  expect(connectorRecoveryDecision(record, { state: 'working', key: 'current-turn' }, 100)).toBe(
    'wait'
  )
  expect(connectorRecoveryDecision(record, { state: 'waiting-user', key: 'approval' }, 100)).toBe(
    'waiting-user'
  )
  record.steps[2]!.diagnosticCode = 'cart-restoration-unconfirmed'
  expect(connectorRecoveryDecision(record, { state: 'settled', key: 'settled' }, 100)).toBe(
    'waiting-user'
  )
  record.steps[2]!.diagnosticCode = 'authoring-validation-failed'
  expect(connectorRecoveryDecision(record, { state: 'settled', key: 'authoring' }, 100)).toBe(
    'resume'
  )
  record.steps[2]!.diagnosticCode = 'live-read-budget-exceeded'
  expect(connectorRecoveryDecision(record, { state: 'settled', key: 'engine-limit' }, 100)).toBe(
    'blocked'
  )
  const interrupted = newConnectorWorkflow('task_222222222222', origin, owner)
  interrupted.roles.push({
    role: 'cart',
    implementation: 'native',
    implementationHash: 'a'.repeat(64),
    steps: []
  })
  connectorWorkflowStep(interrupted, 'recette-portail').state = 'running'
  expect(
    connectorRecoveryDecision(interrupted, { state: 'settled', key: 'crashed-probe' }, 100)
  ).toBe('waiting-user')
  interrupted.portal = {
    manifestDigest: 'a'.repeat(64),
    owner,
    accountFingerprint: 'b'.repeat(64),
    cartRestored: true,
    verifiedAt: 1
  }
  expect(
    connectorRecoveryDecision(
      interrupted,
      { state: 'settled', key: 'legacy-interrupted-probe' },
      100
    )
  ).toBe('waiting-user')
  expect(interrupted.owner).toEqual({
    dispatchId: 'ctx_111111111111',
    sessionId: 'old-worker',
    fence: 7
  })
  record.steps[2]!.diagnosticCode = 'catalogue-timeout'
  reserveConnectorRecovery(record, { state: 'settled', key: 'first-attempt' }, 100)
  expect(
    connectorRecoveryDecision(record, { state: 'settled', key: 'first-attempt' }, 1_000_000)
  ).toBe('wait')
  reserveConnectorRecovery(record, { state: 'settled', key: 'second-attempt' }, 1_000_000)
  reserveConnectorRecovery(record, { state: 'settled', key: 'third-attempt' }, 2_000_000)
  expect(
    connectorRecoveryDecision(record, { state: 'settled', key: 'fourth-attempt' }, 3_000_000)
  ).toBe('blocked')
  record.steps[2]!.diagnosticCode = 'changed-script-failure'
  record.recovery!.state = 'blocked'
  expect(
    connectorRecoveryDecision(record, { state: 'settled', key: 'new-diagnostic' }, 3_000_000)
  ).toBe('resume')
  record.recovery!.attempts = 8
  expect(
    connectorRecoveryDecision(record, { state: 'settled', key: 'new-diagnostic' }, 3_000_000)
  ).toBe('blocked')
})

it('resumes a failed first creation once, conserves its exact draft, and obeys cancellation during preparation', async () => {
  const fixture = await recoveryFixture()
  try {
    const { db, task, coordinator, started, store, ports } = fixture
    let working = false
    let fenceCurrent = true
    const input = {
      ...ports,
      coordinator,
      taskId: task.id,
      origin,
      observe: async (dispatch: typeof started.dispatch) =>
        dispatch.id === started.dispatch.id
          ? {
              state: working ? ('working' as const) : ('settled' as const),
              key: 'failed-old-turn',
              owner: { ...owner, dispatchId: dispatch.id },
              current: () => fenceCurrent,
              legacyDraft: async () => ({
                manifest: blob,
                tests,
                failure: { phase: 'recette-fictive' as const, code: 'catalogue-timeout' }
              })
            }
          : {
              state: 'working' as const,
              key: 'new-turn',
              owner: { dispatchId: dispatch.id, sessionId: 'new-worker', fence: 8 }
            }
    }
    await recoverConnectorWorkflowTask({
      ...input,
      prepare: async () => ({ state: 'waiting-user', code: 'ai-configuration-required' })
    })
    expect(store.readWorkflow(task.id, origin)?.recovery).toMatchObject({
      state: 'waiting-user',
      attempts: 0
    })
    await recoverConnectorWorkflowTask({
      ...input,
      prepare: async () => {
        working = true
        return { state: 'ready', authenticated: false }
      }
    })
    expect(db.getDispatchContext(task.id)?.id).toBe(started.dispatch.id)
    expect(store.readWorkflow(task.id, origin)?.recovery).toMatchObject({
      state: 'waiting-user',
      attempts: 0
    })
    working = false
    await expect(
      recoverConnectorWorkflowTask({
        ...input,
        prepare: async () => {
          fenceCurrent = false
          return { state: 'ready', authenticated: false }
        }
      })
    ).rejects.toThrow('connector-workflow-worker-changed')
    expect(store.readWorkflow(task.id, origin)?.recovery?.attempts).toBe(0)
    fenceCurrent = true
    db.createQuestion({
      runId: coordinator.runId,
      dispatchId: started.dispatch.id,
      askerHandle: 'worker',
      question: 'Please reconnect the supplier account'
    })
    await recoverConnectorWorkflowTask(input)
    expect(db.getDispatchContext(task.id)?.id).toBe(started.dispatch.id)
    expect(store.readWorkflow(task.id, origin)?.recovery?.attempts).toBe(0)
    db.closeQuestionsForDispatch(started.dispatch.id)
    await recoverConnectorWorkflowTask(input)
    const next = db.getDispatchContext(task.id)!
    expect(next).toMatchObject({ status: 'dispatched', retry_of_dispatch_id: started.dispatch.id })
    expect(next.id).not.toBe(started.dispatch.id)
    expect(store.readWorkflow(task.id, origin)).toMatchObject({
      draft: { manifest: blob, tests },
      owner: { dispatchId: next.id, sessionId: 'new-worker', fence: 8 },
      recovery: { attempts: 1, limit: 8, state: 'running' }
    })
    expect(store.readWorkflow(task.id, origin)?.fixture).toBeUndefined()
    expect(store.readWorkflow(task.id, origin)?.portal).toBeUndefined()
    await recoverConnectorWorkflowTask(input)
    expect(db.getDispatchContext(task.id)?.id).toBe(next.id)
    expect(store.readWorkflow(task.id, origin)?.recovery?.attempts).toBe(1)

    db.settleWorkerReport({
      taskId: task.id,
      dispatchId: next.id,
      outcome: 'failed',
      result: 'another fixture failure'
    })
    await expect(
      recoverConnectorWorkflowTask({
        ...input,
        now: () => fixtureNow + 100_000,
        observe: async () => ({
          state: 'settled',
          key: 'failed-new-turn',
          owner: { dispatchId: next.id, sessionId: 'new-worker', fence: 8 }
        }),
        prepare: async () => {
          const latest = db.getTask(task.id)!
          db.updateTaskSpec(task.id, pegolottiConnectorCancellationSpec(latest.spec, true), {
            runId: coordinator.runId,
            spec: latest.spec
          })
          return { state: 'ready', authenticated: false }
        }
      })
    ).rejects.toThrow('connector-workflow-recovery-changed')
    expect(db.getDispatchContext(task.id)?.id).toBe(next.id)
    expect(store.readWorkflow(task.id, origin)?.recovery?.attempts).toBe(1)

    const newer = db.createTask({
      id: connectorTaskId(markerFor(origin), coordinator.runId, checkoutConnectorProtocol, 1),
      runId: coordinator.runId,
      spec: `${markerFor(origin)}\nFournisseur demandé Grossiste\nRévision du connecteur 1`
    })
    db.updateTaskSpec(newer.id, pegolottiConnectorCancellationSpec(newer.spec, true), {
      runId: coordinator.runId,
      spec: newer.spec
    })
    expect(latestConnectorWorkflowRequests(ports.runtime, [coordinator]).get(origin)?.task.id).toBe(
      newer.id
    )
  } finally {
    await fixture.dispose()
  }
})

const markerFor = (value: string) => `Connecteur Pegolotti ADE ${value}`
