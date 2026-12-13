import { expect, it } from 'vitest'
import {
  connectorWorkflowRole,
  connectorWorkflowStep,
  newConnectorWorkflow
} from './connector-workflow-plan'
import { recoveryFixture } from './connector-workflow-recovery.test-fixture'
import { recoverConnectorWorkflowTask } from './connector-workflow-recovery-task'

it('clears a resolved internal-question wait when the same native worker works, while real human waits and proofs remain intact', async () => {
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
    const owner = { dispatchId: dispatch.id, sessionId: 'native-worker', fence: 7 }
    const record = newConnectorWorkflow(task.id, origin, owner)
    record.draft = { manifest: '{"name":"Conserved draft"}', tests: [] }
    record.fixture = { manifestDigest: 'a'.repeat(64), roleHashes: [] }
    record.recovery = {
      attempts: 2,
      limit: 8,
      state: 'waiting-user',
      code: 'workflow-incomplete',
      signature: 'observed-turn',
      nextAt: 0
    }
    store.saveWorkflow(record, 0)
    const input = {
      ...ports,
      taskId: task.id,
      origin,
      coordinator,
      observe: async () => ({
        state: 'working' as const,
        key: 'active-turn',
        owner,
        current: () => true
      })
    }
    const coordinatorWait = {
      ...input,
      observe: async () => ({
        state: 'waiting-user' as const,
        waitReason: 'coordinator' as const,
        key: 'internal-question',
        owner,
        current: () => true
      })
    }
    expect(await recoverConnectorWorkflowTask(coordinatorWait)).toBe('waiting-user')
    expect(store.readWorkflow(task.id, origin)?.recovery?.code).toBe('coordinator-answer-pending')
    expect(await recoverConnectorWorkflowTask(input)).toBe('busy')
    expect(store.readWorkflow(task.id, origin)).toMatchObject({
      recovery: { state: 'running', code: 'workflow-incomplete', attempts: 2 },
      owner: { dispatchId: dispatch.id, sessionId: 'native-worker', fence: 7 },
      draft: { manifest: '{"name":"Conserved draft"}', tests: [] },
      fixture: { manifestDigest: 'a'.repeat(64), roleHashes: [] }
    })
    expect(store.readWorkflow(task.id, origin)?.steps).toEqual(record.steps)
    const blocked = store.readWorkflow(task.id, origin)!
    blocked.recovery = {
      ...blocked.recovery!,
      state: 'blocked',
      code: 'recovery-engine-check-required',
      attempts: 3
    }
    store.saveWorkflow(blocked, blocked.revision)
    const activeInput = {
      ...input,
      store: {
        ...store,
        readWorkflow: (id: string, value: string) => {
          const current = store.readWorkflow(id, value)
          if (current) {
            connectorWorkflowRole(current, 'cart')
            connectorWorkflowStep(current, 'recette-portail').state = 'running'
          }
          return current
        }
      }
    }
    await recoverConnectorWorkflowTask({
      ...activeInput,
      observe: async () => ({
        state: 'working',
        key: 'another-owner',
        owner: { ...owner, fence: 8 },
        current: () => true
      })
    })
    expect(store.readWorkflow(task.id, origin)?.recovery?.state).toBe('blocked')
    await recoverConnectorWorkflowTask(activeInput)
    expect(store.readWorkflow(task.id, origin)?.recovery).toMatchObject({
      state: 'running',
      code: 'workflow-incomplete',
      attempts: 3
    })
    const sharingGranted = store.readWorkflow(task.id, origin)!
    sharingGranted.recovery = {
      ...sharingGranted.recovery!,
      state: 'waiting-user',
      code: 'ai-configuration-required'
    }
    store.saveWorkflow(sharingGranted, sharingGranted.revision)
    await recoverConnectorWorkflowTask(input)
    expect(store.readWorkflow(task.id, origin)?.recovery).toMatchObject({
      state: 'running',
      code: 'workflow-incomplete'
    })
    const signedIn = store.readWorkflow(task.id, origin)!
    signedIn.recovery = {
      ...signedIn.recovery!,
      state: 'waiting-user',
      code: 'portal-user-action-required'
    }
    store.saveWorkflow(signedIn, signedIn.revision)
    await recoverConnectorWorkflowTask({ ...input, portalSignedIn: (id) => id === task.id })
    expect(store.readWorkflow(task.id, origin)?.recovery).toMatchObject({
      state: 'running',
      code: 'workflow-incomplete',
      attempts: 3
    })
    for (const state of ['waiting-user', 'blocked'] as const) {
      for (const code of ['portal-user-action-required', 'cart-restoration-unverified']) {
        const waiting = store.readWorkflow(task.id, origin)!
        waiting.recovery = { ...waiting.recovery!, state, code }
        store.saveWorkflow(waiting, waiting.revision)
        await recoverConnectorWorkflowTask(input)
        expect(store.readWorkflow(task.id, origin)?.recovery).toMatchObject({
          state,
          code,
          attempts: 3
        })
      }
    }
    const human = store.readWorkflow(task.id, origin)!
    human.recovery!.code = 'workflow-incomplete'
    Object.assign(connectorWorkflowStep(human, 'recette-portail'), {
      state: 'waiting-user',
      diagnosticCode: 'cart-restoration-unverified'
    })
    store.saveWorkflow(human, human.revision)
    await recoverConnectorWorkflowTask(coordinatorWait)
    expect(store.readWorkflow(task.id, origin)?.recovery?.state).toBe('waiting-user')
    expect(store.readWorkflow(task.id, origin)?.recovery?.code).toBe('cart-restoration-unverified')
    expect(store.readWorkflow(task.id, origin)?.owner).toEqual(owner)
  } finally {
    await fixture.dispose()
  }
})

it('ends the stored recovery once the delivery is activated', async () => {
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
    const record = newConnectorWorkflow(task.id, origin, {
      dispatchId: dispatch.id,
      sessionId: 'native-worker',
      fence: 7
    })
    record.recovery = {
      attempts: 6,
      limit: 8,
      state: 'running',
      code: 'workflow-incomplete',
      signature: 'observed-turn',
      nextAt: 0
    }
    store.saveWorkflow(record, 0)
    const outcome = await recoverConnectorWorkflowTask({
      ...ports,
      readReceipt: () => ({ status: 'activated', commit: 'a'.repeat(40), supplierId: 'grossiste' }),
      taskId: task.id,
      origin,
      coordinator,
      observe: async () => {
        throw new Error('an activated delivery is not observed')
      }
    })
    expect(outcome).toBe('unavailable')
    expect(store.readWorkflow(task.id, origin)).toMatchObject({ revision: 2 })
    expect(store.readWorkflow(task.id, origin)?.recovery).toBeUndefined()
  } finally {
    await fixture.dispose()
  }
})
