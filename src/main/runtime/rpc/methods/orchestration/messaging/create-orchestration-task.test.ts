import { expect, it } from 'vitest'
import { testOrcaSessionId } from '../../../../../../shared/agent-session/identity/orca-session-address-test-fixture'
import { TaskCreateParams } from '../../../../../../shared/rpc-contract/orchestration/orchestration-params'
import { OrcaRuntimeService } from '../../../../orca-runtime'
import { resolveOrcaSessionParty } from '../../../../orchestration/addressing/orchestration-party'
import { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import type { RpcContext } from '../../../core'
import { createOrchestrationTask } from './create-orchestration-task'

it('replays a stable task only for its current coordinator and its original request', () => {
  const db = new OrchestrationDb(':memory:')
  const runtime = new OrcaRuntimeService()
  runtime.setOrchestrationDb(db)
  const sessionId = testOrcaSessionId('38de6db5-b5ad-424c-8d58-8dd204cb7fe0')
  const caller = {
    ...resolveOrcaSessionParty(sessionId, db),
    orcaSessionId: sessionId,
    sessionId,
    workspaceId: 'fixture-workspace'
  }
  const run = db.createRun({
    objective: 'request processing',
    coordinatorHandle: null,
    coordinatorPaneKey: null,
    coordinatorOrcaSessionId: sessionId
  })
  const ctx: RpcContext = { runtime, orchestrationCaller: caller }
  const params = TaskCreateParams.parse({
    spec: 'request-alpha\noriginal instructions',
    callerTerminalHandle: caller.address,
    run: run.id
  })
  const options = { stableTask: { id: 'task_000000000001', specPrefix: 'request-alpha' } }
  try {
    createOrchestrationTask(params, ctx, options)
    db.updateTaskStatus('task_000000000001', 'completed')
    const replay = createOrchestrationTask(
      { ...params, spec: 'request-alpha\nupdated instructions' },
      ctx,
      options
    )
    expect(replay).toMatchObject({
      id: 'task_000000000001',
      status: 'completed',
      spec: 'request-alpha\noriginal instructions'
    })
    expect(() =>
      createOrchestrationTask({ ...params, spec: 'request-beta\nother instructions' }, ctx, {
        stableTask: { id: 'task_000000000001', specPrefix: 'request-beta' }
      })
    ).toThrow(expect.objectContaining({ code: 'request_mismatch' }))
    const foreignId = testOrcaSessionId('88b38b89-b508-4fa2-b49d-257534c47d43')
    expect(() =>
      createOrchestrationTask(
        params,
        {
          runtime,
          orchestrationCaller: {
            ...resolveOrcaSessionParty(foreignId, db),
            orcaSessionId: foreignId,
            sessionId: foreignId,
            workspaceId: 'fixture-workspace'
          }
        },
        options
      )
    ).toThrow()
    const revoke = () => {
      db.bindRun({
        runId: run.id,
        coordinatorHandle: null,
        coordinatorPaneKey: null,
        coordinatorOrcaSessionId: foreignId
      })
    }
    expect(() =>
      createOrchestrationTask(params, ctx, {
        stableTask: { id: 'task_000000000002', specPrefix: 'request-alpha' },
        assertCurrent: revoke
      })
    ).toThrow(expect.objectContaining({ code: 'consumer_fenced' }))
    expect(db.getTask('task_000000000002')).toBeUndefined()
    db.bindRun({
      runId: run.id,
      coordinatorHandle: null,
      coordinatorPaneKey: null,
      coordinatorOrcaSessionId: sessionId
    })
    expect(() =>
      createOrchestrationTask(params, ctx, { ...options, assertCurrent: revoke })
    ).toThrow(expect.objectContaining({ code: 'consumer_fenced' }))
    expect(db.getTask('task_000000000001')).toMatchObject({
      status: 'completed',
      spec: 'request-alpha\noriginal instructions'
    })
  } finally {
    db.close()
  }
})
