import { expect, it } from 'vitest'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { PegolottiLogStore } from '../pegolotti/pegolotti-logs'
import {
  connectorReviewTestPorts,
  root,
  journal,
  runtime,
  input,
  logs
} from './pegolotti-connector-review-request.test-fixture'
import { requestPegolottiConnectorReview } from './pegolotti-connector-review-request'
import { readConnectorImportProgress } from './pegolotti-codex-connector-progress'
import { pegolottiConnectorCancellationSpec } from '../pegolotti/connector-request-cancellation'
import { readPegolottiConnectorTaskRequest } from '../pegolotti/connector-onboarding'
const ports = connectorReviewTestPorts()

it('creates an owned native upgrade for a user review of an existing bundled connector', async () => {
  ports.version = 4
  ports.activeDispatch = 'bundled:task_111111111111'
  const result = await requestPegolottiConnectorReview(
    runtime,
    { ...input, reason: 'Intégrer le brouillon de commande modifiable.' },
    logs,
    () => true
  )
  if (!('task' in result)) {
    throw new Error('Missing native upgrade')
  }
  expect(readPegolottiConnectorTaskRequest(runtime, result.task.taskId)?.repair).toMatchObject({
    supplierId: 'connector-97850c1158aeaedb',
    replacesDispatchId: 'bundled:task_111111111111',
    operation: 'catalogue'
  })
  expect(
    readPegolottiConnectorTaskRequest(runtime, result.task.taskId)?.repair?.diagnosis
  ).toBeUndefined()
})

it('keeps the user reason durable, joins an active repair and admits a new review after it finishes', async () => {
  const first = await requestPegolottiConnectorReview(runtime, input, logs, () => true)
  if (!('task' in first)) {
    throw new Error('Missing native task')
  }
  const incident = journal.list({ operation: 'catalogue' }).items[0]!
  expect(new PegolottiLogStore(root, '1.0.0').get(incident.id)).toMatchObject({
    code: 'incompatible-response',
    httpStatus: null,
    connectorReview: {
      source: 'user',
      reason: 'Extraire les prix livraison et retrait publiés sur chaque fiche.',
      replacesDispatchId: 'ctx_111111111111'
    }
  })
  expect(await requestPegolottiConnectorReview(runtime, input, logs, () => true)).toMatchObject({
    task: { taskId: first.task.taskId, status: 'dispatched' }
  })
  expect(journal.get(incident.id)?.connectorReview?.id).toBe(incident.connectorReview?.id)
  ports.db!.updateTaskStatus(first.task.taskId, 'completed')
  const next = await requestPegolottiConnectorReview(runtime, input, logs, () => true)
  if (!('task' in next)) {
    throw new Error('Missing new native task')
  }
  expect(next.task.taskId).not.toBe(first.task.taskId)
  expect(ports.db!.getTask(first.task.taskId)?.status).toBe('completed')
})

it('refuses another profile, missing sharing and a delivery replaced during authorization', async () => {
  await expect(
    requestPegolottiConnectorReview(runtime, { ...input, profileId: 'other' }, logs, () => true)
  ).rejects.toThrow()
  ports.allowed = false
  await expect(requestPegolottiConnectorReview(runtime, input, logs, () => true)).rejects.toThrow()
  ports.allowed = true
  ports.afterSharing = () => {
    ports.activeDispatch = 'ctx_222222222222'
    ports.revision++
  }
  await expect(requestPegolottiConnectorReview(runtime, input, logs, () => true)).rejects.toThrow()
  expect(journal.list({}).items).toEqual([])
  expect(ports.db!.listTasks({ runId: ports.coordinator.runId })).toEqual([])
})

it('turns a fresh completed native local read into a sourced correction task without a user review', async () => {
  const task = ports.db!.createTask({
    id: 'task_333333333333',
    runId: ports.coordinator.runId,
    spec: 'Original delivery'
  })
  const dispatch = ports.db!.createDispatchContext({
    taskId: task.id,
    assigneeHandle: 'original-worker',
    creator: {
      kind: 'session',
      orcaSessionId: createOrcaSessionId(() => ports.coordinator.sessionId)
    },
    maxDepth: 8
  })
  ports.db!.updateTaskStatus(task.id, 'dispatched')
  ports.db!.settleWorkerReport({
    taskId: task.id,
    dispatchId: dispatch.id,
    outcome: 'succeeded',
    result: 'Delivered'
  })
  ports.activeDispatch = dispatch.id
  const read = (query?: string) =>
    readConnectorImportProgress(
      'restaurant',
      task.id,
      {
        origin: 'https://grossiste.example.com',
        dispatchId: dispatch.id,
        query,
        reason: 'L’unité carton n’est pas établie pour ce prix.'
      },
      { runtime, getLogs: logs, current: () => true }
    )
  expect((await read()).success).toBe(false)
  ports.catalogueStatus = 'running'
  expect((await read('sau41')).success).toBe(false)
  ports.catalogueStatus = 'complete'
  const result = await read('sau41')
  const response = JSON.parse(result.text)
  expect(response.correction).toMatchObject({ agent: 'started', task: { status: 'dispatched' } })
  expect(ports.db!.getTask(response.correction.task.taskId)?.status).toBe('dispatched')
  expect(journal.list({ operation: 'catalogue' }).items[0]).toMatchObject({
    httpStatus: null,
    connectorReview: {
      source: 'agent',
      proof: { query: 'sau41', productIds: ['sauce'] }
    }
  })
  expect((await read('sau41')).text).toContain(response.correction.task.taskId)
  const failedDispatch = ports.db!.getDispatchContext(response.correction.task.taskId)!
  ports.db!.settleWorkerReport({
    taskId: response.correction.task.taskId,
    dispatchId: failedDispatch.id,
    outcome: 'failed',
    result: 'Technical reader failure'
  })
  for (const recovery of ['busy', 'blocked', 'waiting-user'] as const) {
    ports.recoveryOutcome = recovery
    expect(JSON.parse((await read('sau41')).text).correction).toMatchObject({
      agent: 'waiting',
      recovery,
      task: { taskId: response.correction.task.taskId, status: 'failed' }
    })
    expect(ports.db!.getDispatchContext(response.correction.task.taskId)?.id).toBe(
      failedDispatch.id
    )
  }
  ports.activeDispatch = 'ctx_222222222222'
  expect((await read('sau41')).success).toBe(false)
  expect(ports.db!.getTask(response.correction.task.taskId)?.status).toBe('failed')
  ports.activeDispatch = dispatch.id
  ports.recoveryOutcome = 'resumed'
  expect(JSON.parse((await read('sau41')).text).correction).toMatchObject({
    agent: 'started',
    recovery: 'resumed',
    task: { taskId: response.correction.task.taskId, status: 'dispatched' }
  })
  expect(ports.db!.getDispatchContext(response.correction.task.taskId)?.id).not.toBe(
    failedDispatch.id
  )
  ports.db!.settleWorkerReport({
    taskId: response.correction.task.taskId,
    dispatchId: ports.db!.getDispatchContext(response.correction.task.taskId)!.id,
    outcome: 'succeeded',
    result: 'Corrected'
  })
  expect(JSON.parse((await read('sau41')).text).correction).toMatchObject({
    agent: 'waiting',
    task: { taskId: response.correction.task.taskId, status: 'completed' }
  })
  const correctionTask = ports.db!.getTask(response.correction.task.taskId)!
  ports.db!.updateTaskSpec(
    correctionTask.id,
    pegolottiConnectorCancellationSpec(correctionTask.spec, true),
    { runId: correctionTask.run_id, spec: correctionTask.spec }
  )
  ports.db!.updateTaskStatus(correctionTask.id, 'blocked')
  const cancelled = JSON.parse((await read('sau41')).text).correction
  expect(cancelled).toMatchObject({
    cancelled: true,
    agent: 'waiting',
    task: { taskId: correctionTask.id, status: 'blocked' }
  })
  const requestedByUser = await requestPegolottiConnectorReview(runtime, input, logs, () => true)
  expect('task' in requestedByUser && requestedByUser.task.taskId).not.toBe(correctionTask.id)
  if (!('task' in requestedByUser)) {
    throw new Error('Missing explicit review task')
  }
  expect(JSON.parse((await read('sau41')).text).correction.task.taskId).toBe(
    requestedByUser.task.taskId
  )
  const second = ports.db!.getTask(requestedByUser.task.taskId)!
  ports.db!.updateTaskSpec(second.id, pegolottiConnectorCancellationSpec(second.spec, true), {
    runId: second.run_id,
    spec: second.spec
  })
  ports.db!.settleWorkerReport({
    taskId: second.id,
    dispatchId: ports.db!.getDispatchContext(second.id)!.id,
    outcome: 'failed',
    result: 'Cancelled'
  })
  ports.db!.updateTaskStatus(second.id, 'blocked')
  expect(JSON.parse((await read('sau41')).text).correction).toMatchObject({
    cancelled: true,
    agent: 'waiting',
    task: { taskId: correctionTask.id, status: 'blocked' }
  })
  ports.activeDispatch = 'ctx_222222222222'
  expect((await read('sau41')).success).toBe(false)
  await expect(
    requestPegolottiConnectorReview(runtime, { ...input, source: 'agent' }, logs, () => true)
  ).rejects.toThrow()
})
