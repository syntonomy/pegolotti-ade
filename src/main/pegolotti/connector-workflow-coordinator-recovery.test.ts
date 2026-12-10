import { afterEach, expect, it, vi } from 'vitest'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../shared/agent-session/journal/agent-session-journal-types'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { HOST_TEST_THREAD } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { createQueuedMessageTestRig } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { resumeInterruptedConnectorCoordinator } from './connector-workflow-coordinator-recovery'
import { recoverConnectorWorkflowTask } from './connector-workflow-recovery-task'
import { recoveryFixture } from './connector-workflow-recovery.test-fixture'

afterEach(() => {
  setStructuredAgentSessionHost(null)
  vi.restoreAllMocks()
})

async function fixture() {
  const workflow = await recoveryFixture()
  const { coordinator, task, ports, db, started } = workflow
  await ports.start(
    coordinator,
    { taskId: task.id, runId: coordinator.runId, status: 'failed' },
    started.dispatch.id,
    () => {}
  )
  const dispatch = db.getDispatchContext(task.id)!
  const question = db.createQuestion({
    runId: coordinator.runId,
    dispatchId: dispatch.id,
    askerHandle: 'term:recovered-worker',
    question: 'Vérifier le diagnostic natif avant de poursuivre.'
  })
  const native = await createQueuedMessageTestRig({
    sessionId: coordinator.sessionId,
    location: {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: coordinator.workspaceId,
      workspaceKind: 'folder'
    },
    restartable: true,
    probeOwner: async () => ({ outcome: 'pid-absent' })
  })
  setStructuredAgentSessionHost(native.host)
  await native.workingSend()
  native
    .providerEvents()
    .appendItem(
      { provider: 'codex', threadId: HOST_TEST_THREAD, turnId: 'coordinator-work', ordinal: 1 },
      { kind: 'turn', turnId: 'coordinator-work', state: 'running' },
      { turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
  await native.host.flushStreamedEvents(coordinator.sessionId)
  const resume = (assertCurrent = () => {}) =>
    resumeInterruptedConnectorCoordinator({
      runtime: ports.runtime,
      coordinator,
      dispatchId: dispatch.id,
      assertCurrent
    })
  const restart = async () => {
    await native.quitRestartHostProcess()
    setStructuredAgentSessionHost(native.host)
  }
  const history = async () => {
    const result = await native.host.history({
      sessionId: coordinator.sessionId,
      direction: 'tail'
    })
    if (!result.ok) {
      throw new Error('Coordinator history unavailable')
    }
    return result.page
  }
  return {
    ...workflow,
    native,
    dispatch,
    question,
    resume,
    restart,
    history,
    dispose: async () => {
      setStructuredAgentSessionHost(null)
      await native.dispose()
      await workflow.dispose()
    }
  }
}

it('reopens the interrupted coordinator through workflow recovery without claiming provider acceptance', async () => {
  const value = await fixture()
  try {
    await value.restart()
    const outcome = await recoverConnectorWorkflowTask({
      ...value.ports,
      coordinator: value.coordinator,
      taskId: value.task.id,
      origin: 'https://grossiste.example.com',
      observe: async () => ({
        state: 'waiting-user',
        waitReason: 'coordinator',
        key: 'pending-native-question',
        owner: { dispatchId: value.dispatch.id, sessionId: 'worker', fence: 1 }
      }),
      resumeCoordinator: (_coordinator, _dispatchId, guard) => value.resume(guard)
    })
    expect(outcome).toBe('waiting-user')
    const continuation = (await value.history()).submissions.find((send) => send.origin === 'host')
    expect(continuation).toMatchObject({ dispatchState: 'pending', origin: 'host' })
    if (!continuation) {
      throw new Error('Missing native continuation')
    }
    await vi.waitFor(async () => {
      expect(await value.native.submission(continuation.clientMessageId)).toHaveProperty(
        'handedOverAt'
      )
    })
    await value.native.settleAccepted(continuation.clientMessageId, 'coordinator-resumed')
    expect(await value.native.submission(continuation.clientMessageId)).toMatchObject({
      dispatchState: 'accepted'
    })
    expect(value.db.getQuestion(value.question.message.id)?.status).toBe('pending')
    expect(await value.resume()).toBe(false)
    expect(
      (await value.history()).submissions.findLast((send) => send.origin === 'host')
        ?.clientMessageId
    ).toBe(continuation.clientMessageId)
    await value.restart()
    expect(await value.resume()).toBe(false)
    expect(
      (await value.history()).submissions.findLast((send) => send.origin === 'host')
        ?.clientMessageId
    ).toBe(continuation.clientMessageId)
  } finally {
    await value.dispose()
  }
})

it('does not continue a personal cancellation', async () => {
  const value = await fixture()
  try {
    await value.native.stop()
    await value.restart()
    expect(await value.resume()).toBe(false)
    expect((await value.history()).submissions.some((send) => send.origin === 'host')).toBe(false)
  } finally {
    await value.dispose()
  }
})

it('revalidates the pending question inside native continuation admission', async () => {
  const value = await fixture()
  try {
    await value.restart()
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const continueInterrupted = value.native.host.restartResume.continueInterrupted
    vi.spyOn(value.native.host.restartResume, 'continueInterrupted').mockImplementation(
      async (...args) => {
        entered.resolve()
        await release.promise
        return continueInterrupted(...args)
      }
    )
    const resuming = value.resume()
    await entered.promise
    value.db.answerQuestion({
      messageId: value.question.message.id,
      runId: value.coordinator.runId,
      consumerGeneration: value.db.getRun(value.coordinator.runId)!.consumer_generation,
      body: 'Décision reçue.'
    })
    release.resolve()
    await expect(resuming).resolves.toBe(false)
    expect((await value.history()).submissions.some((send) => send.origin === 'host')).toBe(false)
    expect(value.db.getQuestion(value.question.message.id)?.status).toBe('answered')
  } finally {
    await value.dispose()
  }
})

it('reconciles an unaccepted continuation at cold open before admitting the current restart', async () => {
  const value = await fixture()
  try {
    await value.restart()
    expect(await value.resume()).toBe(false)
    const previous = (await value.history()).submissions.find((send) => send.origin === 'host')
    expect(previous?.dispatchState).toBe('pending')
    await value.restart()
    expect(await value.resume()).toBe(false)
    const resumed = (await value.history()).submissions.findLast((send) => send.origin === 'host')
    expect(resumed).toMatchObject({ dispatchState: 'pending', origin: 'host' })
    expect(resumed?.clientMessageId).not.toBe(previous?.clientMessageId)
    expect(value.db.getQuestion(value.question.message.id)?.status).toBe('pending')
  } finally {
    await value.dispose()
  }
})

it.each([true, false])(
  'keeps later ordinary work after restart (host authored: %s)',
  async (internal) => {
    const value = await fixture()
    try {
      await value.restart()
      const sent = value.native.send(
        'Nouvelle demande indépendante',
        undefined,
        internal ? { internal: true } : undefined
      )
      await sent.result
      await value.restart()
      expect(await value.resume()).toBe(false)
      const page = await value.history()
      expect(page.submissions.findLast((send) => send.clientMessageId === sent.id)).toMatchObject({
        clientMessageId: sent.id
      })
      expect(page.submissions.findLast((send) => send.origin === 'host')?.clientMessageId).toBe(
        internal ? sent.id : undefined
      )
      expect(value.db.getQuestion(value.question.message.id)?.status).toBe('pending')
    } finally {
      await value.dispose()
    }
  }
)
