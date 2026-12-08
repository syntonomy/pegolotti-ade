import { beforeEach, expect, it, vi } from 'vitest'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import { pegolottiCodexConnectorPlanTool } from './pegolotti-codex-connector-plan-tool'

const fixture = vi.hoisted(() => ({
  admitted: true,
  current: true,
  coordinatorCurrent: true,
  status: 'dispatched',
  profileId: 'restaurant',
  dispatchId: 'ctx_111111111111'
}))
vi.mock('./pegolotti-codex-connector-worker-origin', () => ({
  pegolottiCodexConnectorWorkerOrigin: async () =>
    fixture.admitted
      ? {
          profileId: fixture.profileId,
          dispatchId: fixture.dispatchId,
          workerSessionId: 'native-worker',
          request: { taskId: 'task_111111111111', runId: 'run-fixture' },
          isCurrent: () => fixture.current,
          isCoordinatorCurrent: () => fixture.coordinatorCurrent
        }
      : undefined
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: origin admission is replaced at its boundary; this fixture supplies the sole remaining task-status read.
const runtime = {
  getOrchestrationDb: () => ({ getTask: () => ({ status: fixture.status }) })
} as unknown as OrcaRuntimeService
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked origin admission never reads profile logs.
const getLogs = () => ({}) as PegolottiLogStore
const origin = { sessionId: 'native-worker', workspaceId: 'connector-folder', fence: 7 }
const plan = {
  explanation: 'Lecture catalogue en cours.',
  plan: [
    { step: 'Découvrir le fournisseur', status: 'completed' },
    { step: 'Vérifier le catalogue réel', status: 'in_progress' },
    { step: 'Confirmer le premier import', status: 'pending' }
  ]
}
const call = (arguments_: unknown = plan) => ({
  ...origin,
  acquisitionGeneration: 'generation-current',
  threadId: 'thread-current',
  turnId: 'turn-current',
  callId: 'call-current',
  arguments: arguments_,
  signal: new AbortController().signal
})

beforeEach(() => {
  Object.assign(fixture, {
    admitted: true,
    current: true,
    coordinatorCurrent: true,
    status: 'dispatched',
    profileId: 'restaurant',
    dispatchId: 'ctx_111111111111'
  })
})

it('acknowledges a bounded checklist for the current worker and after its delivery without claiming native proof', async () => {
  const tool = (await pegolottiCodexConnectorPlanTool(runtime, getLogs)(origin))!
  expect(await tool.invoke(call())).toEqual({
    success: true,
    text: '{"status":"plan-recorded"}'
  })
  fixture.status = 'completed'
  expect(await tool.invoke(call())).toEqual({
    success: true,
    text: '{"status":"plan-recorded"}'
  })
})

it('refuses malformed plans and calls whose worker, coordinator, profile or attempt authority changed', async () => {
  const resolve = pegolottiCodexConnectorPlanTool(runtime, getLogs)
  fixture.admitted = false
  expect(await resolve(origin)).toBeUndefined()
  fixture.admitted = true
  const tool = (await resolve(origin))!
  for (const invalid of [
    { plan: [{ step: 'Lecture', status: 'verified' }] },
    { plan: [{ step: ' ', status: 'pending' }] },
    { plan: [{ step: 'Lecture', status: 'pending', proof: 'claimed' }] },
    { plan: Array.from({ length: 33 }, () => ({ step: 'Lecture', status: 'pending' })) },
    { ...plan, explanation: 'a'.repeat(1001) }
  ]) {
    expect((await tool.invoke(call(invalid))).success).toBe(false)
  }
  for (const replacement of [
    { sessionId: 'other-worker' },
    { workspaceId: 'other-folder' },
    { fence: 8 }
  ]) {
    expect((await tool.invoke({ ...call(), ...replacement })).success).toBe(false)
  }
  const cancelled = new AbortController()
  cancelled.abort()
  expect((await tool.invoke({ ...call(), signal: cancelled.signal })).success).toBe(false)
  fixture.coordinatorCurrent = false
  expect((await tool.invoke(call())).success).toBe(false)
  fixture.coordinatorCurrent = true
  fixture.current = false
  expect((await tool.invoke(call())).success).toBe(false)
  fixture.current = true
  fixture.profileId = 'another-restaurant'
  expect((await tool.invoke(call())).success).toBe(false)
  fixture.profileId = 'restaurant'
  fixture.dispatchId = 'ctx_222222222222'
  expect((await tool.invoke(call())).success).toBe(false)
  fixture.dispatchId = 'ctx_111111111111'
  fixture.status = 'failed'
  expect((await tool.invoke(call())).success).toBe(false)
})
