import { expect, it } from 'vitest'
import { pegolottiConnectorCancellationSpec } from './connector-request-cancellation'
import { connectorWorkflowStep, newConnectorWorkflow } from './connector-workflow-plan'
import { recoveryFixture } from './connector-workflow-recovery.test-fixture'
import type { ConnectorRecoveryWorker } from './connector-workflow-recovery-worker'
import { recoverConnectorWorkflowTask } from './connector-workflow-recovery-task'

it('allows one explicit retry after an exhausted budget, preserving all human and native authority guards', async () => {
  const fixture = await recoveryFixture()
  try {
    const { ports, db, task, coordinator, started, store } = fixture
    await ports.start(
      coordinator,
      { taskId: task.id, runId: coordinator.runId, status: 'failed' },
      started.dispatch.id,
      () => {}
    )
    const dispatch = db.getDispatchContext(task.id)!
    const origin = 'https://grossiste.example.com'
    let fence = 7
    let state: ConnectorRecoveryWorker['state'] = 'idle'
    let prepared = true
    const record = newConnectorWorkflow(task.id, origin, {
      dispatchId: dispatch.id,
      sessionId: 'native-worker',
      fence: 7
    })
    record.draft = { manifest: '{"name":"Conserved fictional draft"}', tests: [] }
    record.recovery = {
      attempts: 8,
      limit: 8,
      signature: 'previous-proof',
      signatures: [{ signature: 'a'.repeat(64), attempts: 3 }],
      state: 'blocked',
      nextAt: 0,
      code: 'recovery-engine-check-required'
    }
    store.saveWorkflow(record, 0)
    const input = {
      ...ports,
      taskId: task.id,
      origin,
      coordinator,
      now: () => 1_000_000,
      observe: async () => {
        const observedFence = fence
        return {
          state,
          key: 'observed-idle-turn',
          owner: { dispatchId: dispatch.id, sessionId: 'native-worker', fence: observedFence },
          current: () => fence === observedFence
        }
      },
      prepare: async (): ReturnType<typeof ports.prepare> =>
        prepared
          ? { state: 'ready', authenticated: true }
          : { state: 'waiting-user', code: 'ai-configuration-required' },
      resume: async (
        ...args: Parameters<
          NonNullable<Parameters<typeof recoverConnectorWorkflowTask>[0]['resume']>
        >
      ) => {
        args[4]()
        fence = 8
        state = 'working'
        await args[8]?.()
      }
    }
    expect(await recoverConnectorWorkflowTask(input)).toBe('blocked')
    state = 'working'
    expect(await recoverConnectorWorkflowTask({ ...input, manual: true })).toBe('busy')
    state = 'unknown'
    expect(await recoverConnectorWorkflowTask({ ...input, manual: true })).toBe('waiting-user')
    state = 'idle'
    prepared = false
    expect(await recoverConnectorWorkflowTask({ ...input, manual: true })).toBe('waiting-user')
    expect(store.readWorkflow(task.id, origin)?.recovery?.attempts).toBe(8)

    prepared = true
    const uncertain = store.readWorkflow(task.id, origin)!
    Object.assign(connectorWorkflowStep(uncertain, 'recette-portail'), {
      state: 'waiting-user',
      blockedBy: [],
      diagnosticCode: 'cart-restoration-unverified'
    })
    store.saveWorkflow(uncertain, uncertain.revision)
    expect(await recoverConnectorWorkflowTask({ ...input, manual: true })).toBe('waiting-user')
    expect(store.readWorkflow(task.id, origin)).toMatchObject({
      recovery: { attempts: 8 },
      owner: { fence: 7 }
    })
    const verifiedFixture = store.readWorkflow(task.id, origin)!
    Object.assign(connectorWorkflowStep(verifiedFixture, 'recette-portail'), {
      state: 'locked',
      blockedBy: ['recette-fictive']
    })
    delete connectorWorkflowStep(verifiedFixture, 'recette-portail').diagnosticCode
    store.saveWorkflow(verifiedFixture, verifiedFixture.revision)

    expect(await recoverConnectorWorkflowTask({ ...input, manual: true })).toBe('resumed')
    expect(db.getDispatchContext(task.id)?.id).toBe(dispatch.id)
    expect(store.readWorkflow(task.id, origin)).toMatchObject({
      draft: { manifest: '{"name":"Conserved fictional draft"}', tests: [] },
      owner: { dispatchId: dispatch.id, sessionId: 'native-worker', fence: 8 },
      recovery: { attempts: 1, limit: 8, state: 'running' }
    })
    expect(await recoverConnectorWorkflowTask({ ...input, manual: true })).toBe('busy')
    expect(store.readWorkflow(task.id, origin)?.recovery?.attempts).toBe(1)
    const latest = db.getTask(task.id)!
    db.updateTaskSpec(task.id, pegolottiConnectorCancellationSpec(latest.spec, true), {
      runId: coordinator.runId,
      spec: latest.spec
    })
    expect(await recoverConnectorWorkflowTask({ ...input, manual: true })).toBe('unavailable')
    expect(store.readWorkflow(task.id, origin)?.recovery?.attempts).toBe(1)
  } finally {
    await fixture.dispose()
  }
})
