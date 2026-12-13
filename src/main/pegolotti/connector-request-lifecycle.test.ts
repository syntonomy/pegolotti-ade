import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import type { PegolottiConnectorRequestTarget } from '../../shared/pegolotti-connector-requests'
import { createStore, closeTestStores, testState } from '../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import {
  connectorTaskId,
  checkoutConnectorProtocol,
  nextConnectorRequestTask
} from './connector-request-selection'
import { resumePegolottiConnectorAfterLogin } from './connector-onboarding-resume'
import * as connectorWorkerDiscovery from './connector-worker-discovery'
import { connectorRepairTaskId } from './connector-repair-task'
import { pegolottiConnectorIdForOrigin } from './connector-activation-record'
import {
  cancelPegolottiConnectorRequest,
  connectorRequestActions,
  retryPegolottiConnectorRequest
} from './connector-request-lifecycle'

async function requestFixture() {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-request-lifecycle-'))
  testState.dir = root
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
  const marker = 'Connecteur Pegolotti ADE https://dessert.example.com'
  const task = db.createTask({
    id: connectorTaskId(marker, run.id, checkoutConnectorProtocol),
    runId: run.id,
    spec: `${marker}\nFournisseur demandé Desserts`
  })
  const coordinator = {
    sessionId,
    workspaceId: 'folder:connectors',
    runId: run.id,
    connectorMode: 'native' as const
  }
  const target: PegolottiConnectorRequestTarget = {
    profileId: 'restaurant',
    runId: run.id,
    taskId: task.id,
    dispatchId: null
  }
  const context = {
    runtime,
    profileId: 'restaurant',
    coordinator,
    receipt: null,
    target,
    assertCurrent: () => {}
  }
  return {
    db,
    runtime,
    task,
    coordinator,
    context,
    dispatch: (handle: string) =>
      db.createDispatchContext({
        taskId: task.id,
        assigneeHandle: handle,
        creator: { kind: 'session', orcaSessionId: sessionId },
        maxDepth: 8
      }),
    dispose: async () => {
      db.close()
      await closeTestStores()
      await rm(root, { recursive: true, force: true })
    }
  }
}

it('preserves the current native worker when its portal connects without the legacy activation marker', async () => {
  const fixture = await requestFixture()
  const resume = vi
    .spyOn(connectorWorkerDiscovery, 'updateConnectorWorkerDiscovery')
    .mockImplementation(async (_runtime, _coordinator, _task, _dispatchId, assertCurrent) => {
      assertCurrent()
    })
  try {
    const { db, runtime, task, coordinator } = fixture
    const { dispatch } = db.createStartingWorkerDispatch({
      taskId: task.id,
      creator: { kind: 'session', orcaSessionId: coordinator.sessionId },
      maxDepth: 8,
      startOptions: { agent: 'codex' }
    })
    db.prepareStartingWorkerAuthority({
      dispatchId: dispatch.id,
      handle: 'term:connected-native-worker',
      paneKey: 'tab_worker:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      processIncarnation: 'native-worker-fixture',
      worktreeId: coordinator.workspaceId,
      effects: [],
      setupState: 'not_configured'
    })
    db.markWorkerDispatchReady(dispatch.id)
    await resumePegolottiConnectorAfterLogin(runtime, coordinator, task.id, () => true, 'test')
    await resumePegolottiConnectorAfterLogin(runtime, coordinator, task.id, () => true, 'test')
    expect(db.getDispatchContext(task.id)).toMatchObject({
      id: dispatch.id,
      status: 'dispatched'
    })
    expect(db.getWorkerDispatch(dispatch.id)?.state).toBe('ready')
    expect(db.getTask(task.id)?.status).toBe('dispatched')
  } finally {
    resume.mockRestore()
    await fixture.dispose()
  }
})

it('persists cancellation before dispatch, refuses login resumption, and retries the same request', async () => {
  const fixture = await requestFixture()
  try {
    const { db, runtime, task, coordinator, context } = fixture
    await cancelPegolottiConnectorRequest({
      ...context,
      stop: async () => {
        throw new Error('No worker exists')
      }
    })
    const cancelled = db.getTask(task.id)!
    expect(connectorRequestActions(runtime, cancelled, undefined, null)).toMatchObject({
      state: 'cancelled',
      canCancel: false,
      canRetry: true
    })
    await expect(
      resumePegolottiConnectorAfterLogin(runtime, coordinator, task.id, () => true, 'test')
    ).rejects.toThrow('La demande de connecteur a changé pendant la connexion.')
    const newRequest = await nextConnectorRequestTask(
      runtime,
      'https://dessert.example.com',
      coordinator.runId,
      'https://dessert.example.com/'
    )
    expect(newRequest.revision).toBe(1)
    expect(newRequest.id).not.toBe(task.id)
    await retryPegolottiConnectorRequest({
      ...context,
      prepare: async () => {},
      start: async (target, previous, guard) => {
        guard()
        db.createStartingWorkerDispatch({
          taskId: target.taskId,
          creator: { kind: 'session', orcaSessionId: coordinator.sessionId },
          maxDepth: 8,
          startOptions: { agent: 'codex' },
          ...(previous && { retryOf: previous })
        })
      }
    })
    expect(db.getTask(task.id)?.status).toBe('dispatched')
    expect(db.listTasks({ runId: coordinator.runId }).map((entry) => entry.id)).toEqual([task.id])
  } finally {
    await fixture.dispose()
  }
})

it('cancels and restarts a repair without recreating the supplier request', async () => {
  const fixture = await requestFixture()
  try {
    const { db, runtime, context, coordinator } = fixture
    const supplierId = pegolottiConnectorIdForOrigin('https://dessert.example.com')
    const incidentId = 'c0c6b88f-ab92-4842-afc0-812c7806719a'
    const task = db.createTask({
      id: connectorRepairTaskId(coordinator.runId, supplierId, incidentId),
      runId: coordinator.runId,
      spec: `Connecteur Pegolotti ADE https://dessert.example.com\nFournisseur demandé Desserts\nRéparation du connecteur ${supplierId} ${incidentId} ctx_222222222222\nOpération catalogue`
    })
    const repair = { ...context, target: { ...context.target, taskId: task.id } }
    await cancelPegolottiConnectorRequest({ ...repair, stop: async () => {} })
    expect(connectorRequestActions(runtime, db.getTask(task.id)!, undefined, null)).toMatchObject({
      state: 'cancelled',
      canCancel: false,
      canRetry: true
    })
    await retryPegolottiConnectorRequest({
      ...repair,
      prepare: async () => {},
      start: async (target, _previous, guard) => {
        guard()
        db.createStartingWorkerDispatch({
          taskId: target.taskId,
          creator: { kind: 'session', orcaSessionId: coordinator.sessionId },
          maxDepth: 8,
          startOptions: { agent: 'codex' }
        })
      }
    })
    expect(db.getTask(task.id)?.status).toBe('dispatched')
  } finally {
    await fixture.dispose()
  }
})

it('keeps cancellation effective when worker_done arrives during stop and preserves both reports', async () => {
  const fixture = await requestFixture()
  try {
    const { db, runtime, task, context } = fixture
    const dispatched = fixture.dispatch('term:connector')
    db.updateTaskStatus(task.id, 'dispatched', 'Observation fournisseur conservée')
    let confirmStop: () => void = () => {}
    const stopping = new Promise<void>((resolve) => {
      confirmStop = resolve
    })
    const cancellation = cancelPegolottiConnectorRequest({
      ...context,
      target: { ...context.target, dispatchId: dispatched.id },
      stop: async (dispatchId, guard) => {
        await stopping
        guard()
        db.beginWorkerStop(dispatchId, 'test-runtime')
      }
    })
    expect(
      connectorRequestActions(runtime, db.getTask(task.id)!, db.getDispatchContext(task.id), null)
        .state
    ).toBe('dispatched')
    db.updateTaskStatus(task.id, 'completed', 'Rapport reçu pendant l’annulation')
    await expect(
      resumePegolottiConnectorAfterLogin(runtime, fixture.coordinator, task.id, () => true, 'test')
    ).rejects.toThrow('La demande de connecteur a changé pendant la connexion.')
    confirmStop()
    await cancellation
    expect(db.getDispatchContext(task.id)?.status).toBe('completed')
    expect(
      connectorRequestActions(runtime, db.getTask(task.id)!, db.getDispatchContext(task.id), null)
        .state
    ).toBe('cancelled')
    expect(JSON.parse(db.getTask(task.id)!.result!)).toMatchObject({
      previousResult: 'Observation fournisseur conservée',
      interruptedResult: 'Rapport reçu pendant l’annulation'
    })
  } finally {
    await fixture.dispose()
  }
})

it('refuses a stale attempt and another profile without stopping the current request', async () => {
  const fixture = await requestFixture()
  try {
    const { db, task, context } = fixture
    const old = fixture.dispatch('term:first')
    db.beginWorkerStop(old.id, 'test-runtime')
    db.updateTaskStatus(task.id, 'ready')
    const current = fixture.dispatch('term:second')
    await expect(
      cancelPegolottiConnectorRequest({
        ...context,
        target: { ...context.target, dispatchId: old.id },
        stop: async () => {
          throw new Error('Obsolete attempt must not stop')
        }
      })
    ).rejects.toThrow('La demande a changé.')
    await expect(
      cancelPegolottiConnectorRequest({
        ...context,
        target: { ...context.target, profileId: 'other-restaurant', dispatchId: current.id },
        stop: async () => {
          throw new Error('Another profile must not stop')
        }
      })
    ).rejects.toThrow('La demande a changé.')
    expect(db.getTask(task.id)?.status).toBe('dispatched')
    expect(db.getDispatchContext(task.id)).toMatchObject({ id: current.id, status: 'dispatched' })
  } finally {
    await fixture.dispose()
  }
})

it('cancels a blocked request by settling its active worker before recording the cancellation result', async () => {
  const fixture = await requestFixture()
  try {
    const { db, runtime, task, coordinator, context } = fixture
    const { dispatch } = db.createStartingWorkerDispatch({
      taskId: task.id,
      creator: { kind: 'session', orcaSessionId: coordinator.sessionId },
      maxDepth: 8,
      startOptions: { agent: 'codex' }
    })
    db.prepareStartingWorkerAuthority({
      dispatchId: dispatch.id,
      handle: 'term_connector',
      paneKey: 'tab_worker:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      processIncarnation: 'worker-fixture',
      worktreeId: 'folder:connectors',
      effects: [],
      setupState: 'not_configured'
    })
    db.markWorkerDispatchReady(dispatch.id)
    db.updateTaskStatus(task.id, 'dispatched', 'Observation fournisseur conservée')
    db.beginWorkerStop(dispatch.id, 'previous-runtime')
    expect(
      connectorRequestActions(runtime, db.getTask(task.id)!, db.getDispatchContext(task.id), null)
    ).toMatchObject({ state: 'blocked', canCancel: true, canRetry: false })
    await cancelPegolottiConnectorRequest({
      ...context,
      target: { ...context.target, dispatchId: dispatch.id },
      stop: async (id, guard) => {
        guard()
        db.beginWorkerStop(id, 'current-runtime')
        db.settleWorkerStop(id)
      }
    })
    expect(
      connectorRequestActions(runtime, db.getTask(task.id)!, db.getDispatchContext(task.id), null)
    ).toMatchObject({ state: 'cancelled', canCancel: false, canRetry: true })
    expect(JSON.parse(db.getTask(task.id)!.result!)).toEqual({
      kind: 'pegolotti-connector-request-cancelled',
      previousResult: 'Observation fournisseur conservée',
      confirmed: true
    })
  } finally {
    await fixture.dispose()
  }
})

it('offers retry for a delivery rejected after the agent completed without rewriting its task status', async () => {
  const fixture = await requestFixture()
  try {
    const { db, runtime, task } = fixture
    fixture.dispatch('term:delivered')
    db.updateTaskStatus(task.id, 'completed', 'Manifeste livré par l’agent')
    expect(
      connectorRequestActions(runtime, db.getTask(task.id)!, db.getDispatchContext(task.id), {
        status: 'rejected',
        reason: 'recipe-failed'
      })
    ).toMatchObject({ state: 'failed', canRetry: true })
    expect(db.getTask(task.id)?.status).toBe('completed')
  } finally {
    await fixture.dispose()
  }
})

it('keeps completed agent work pending until its activation receipt without changing task success', async () => {
  const fixture = await requestFixture()
  try {
    fixture.db.updateTaskStatus(fixture.task.id, 'completed', 'Manifest delivered')
    const task = fixture.db.getTask(fixture.task.id)!
    expect(connectorRequestActions(fixture.runtime, task, undefined, null)).toMatchObject({
      state: 'completed',
      activationPending: true,
      canCancel: true,
      canRetry: false
    })
    const activated = connectorRequestActions(fixture.runtime, task, undefined, {
      status: 'activated',
      supplierId: 'connector-0123456789abcdef',
      commit: 'fixture'
    })
    expect(activated).not.toHaveProperty('activationPending')
    expect(activated.canCancel).toBe(false)
    const rejected = connectorRequestActions(fixture.runtime, task, undefined, {
      status: 'rejected',
      reason: 'recipe-failed'
    })
    expect(rejected).toMatchObject({ state: 'failed', canRetry: true })
    expect(rejected).not.toHaveProperty('activationPending')
  } finally {
    await fixture.dispose()
  }
})
