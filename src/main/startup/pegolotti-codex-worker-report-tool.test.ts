import { expect, it, vi } from 'vitest'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import {
  PEGOLOTTI_PRODUCTS_TEMPLATE,
  PEGOLOTTI_STOCKS_TEMPLATE
} from '../../shared/bots/bot-template-catalog/pegolotti'
import { makeTestBot } from '../bots/bot.test-fixture'
import { delegatePegolottiStockReport } from '../pegolotti/pegolotti-stock-delegation'
import { readPegolottiNativeDelegationStatus } from '../pegolotti/pegolotti-native-delegation-status'
import { withPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  COORDINATOR,
  PEER_CHAT,
  WAIT,
  connectionFor,
  db,
  host,
  root,
  runtime,
  turnText
} from '../runtime/orchestration/terminal-authority/structured-sessions/structured-chat-coordinator-mail-rig.test-fixture'
import { attachParams } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-chat-coordinator-fake-codex-fixture'
import { resolveOrchestrationSessionCaller } from '../runtime/rpc/orchestration/callers/orchestration-session-caller'
import { orchestrationRequest } from '../runtime/rpc/orchestration/callers/session.test-fixture'
import { pegolottiCodexWorkerReportTool } from './pegolotti-codex-worker-report-tool'
import { guardPegolottiCodexTool } from './pegolotti-codex-tool-authority'
import { askPegolottiConnectorCoordinator } from './pegolotti-codex-connector-question-tool'

const composition = vi.hoisted(
  (): {
    runtime: OrcaRuntimeService | null
    activeOrcaProfile: { profile: { id: string } }
  } => ({ runtime: null, activeOrcaProfile: { profile: { id: 'restaurant' } } })
)
vi.mock('./main-process-state', () => ({ mainProcessState: composition }))

const principal = makeTestBot({
  id: 'principal',
  folderWorkspaceId: 'principal-home',
  pegolottiManagedRole: 'main-assistant',
  chatSessionId: COORDINATOR
})
const specialist = makeTestBot({
  id: 'stocks',
  folderWorkspaceId: 'stocks-home',
  pegolottiManagedRole: 'stocks',
  templateId: PEGOLOTTI_STOCKS_TEMPLATE,
  chatSessionId: PEER_CHAT
})

async function assignedStockTask(reportingBot = specialist) {
  composition.runtime = runtime
  vi.spyOn(runtime.bots, 'enabled').mockReturnValue(true)
  vi.spyOn(runtime.bots, 'list').mockReturnValue([principal, specialist])
  const surface = { callerKey: 'pegolotti-worker-report' }
  await host.attach(surface, attachParams(COORDINATOR, root, principal.folderWorkspaceId))
  await host.setSessionTabVisibility(COORDINATOR, true)
  await host.create(surface, attachParams(PEER_CHAT, root, specialist.folderWorkspaceId))
  await host.setSessionTabVisibility(PEER_CHAT, true)
  const { caller } = await resolveOrchestrationSessionCaller(
    runtime,
    orchestrationRequest('orchestration.dispatch', {}, { sessionId: COORDINATOR }),
    undefined,
    'from'
  )
  if (!caller || caller.kind === 'peer') {
    throw new Error('An admitted principal is required')
  }
  const pending = delegatePegolottiStockReport(
    { runtime, profileId: 'restaurant', isCurrentProfile: () => true },
    {
      caller,
      recipientBotId: specialist.id,
      requestId: 'stock-native-report',
      productId: 'flour',
      productName: 'Farine',
      history: false
    }
  )
  const worker = await vi.waitFor(() => {
    const connection = connectionFor(PEER_CHAT)
    if (!connection.turns.at(-1)) {
      throw new Error('The task has not reached the worker')
    }
    return connection
  }, WAIT)
  const turn = worker.turns.at(-1)!
  worker.handlers.onNotification?.('turn/started', { turn: { id: 'turn-1' } })
  worker.handlers.onNotification?.('item/completed', {
    item: {
      type: 'userMessage',
      id: 'accepted-stock-task',
      clientId: turn.clientUserMessageId,
      content: [{ type: 'text', text: turnText(turn) }]
    }
  })
  await host.flushStreamedEvents(PEER_CHAT)
  const receipt = await pending
  vi.mocked(runtime.bots.list).mockReturnValue([principal, reportingBot])
  const record = host.deps.store.getRecord(PEER_CHAT)!
  const origin = {
    sessionId: PEER_CHAT,
    workspaceId: record.location.workspaceId,
    fence: record.lease.runtimeFence
  }
  const resolved = pegolottiCodexWorkerReportTool(runtime)(origin)
  if (!resolved) {
    throw new Error('The managed worker needs its native reporting tool')
  }
  const tool = guardPegolottiCodexTool(resolved, origin, runtime)
  const abort = new AbortController()
  const call = {
    ...origin,
    acquisitionGeneration: 'stock-acquisition',
    threadId: worker.threadId!,
    turnId: 'turn-1',
    callId: 'stock-report',
    arguments: { outcome: 'succeeded', report: '{"article":"Farine","solde":12.4,"unite":"kg"}' },
    signal: abort.signal
  }
  return { receipt, tool, call, abort }
}

it('settles the worker’s actual stock task and returns its report to the principal without a shell', async () => {
  const { receipt, tool, call } = await assignedStockTask()
  expect(db.getTask(receipt.taskId)?.status).toBe('dispatched')
  expect(
    (
      await tool.invoke({
        ...call,
        arguments: { ...call.arguments, dispatchId: 'foreign-dispatch' }
      })
    ).success
  ).toBe(false)
  expect(db.getTask(receipt.taskId)?.status).toBe('dispatched')

  expect((await tool.invoke(call)).success).toBe(true)
  expect(db.getTask(receipt.taskId)?.status).toBe('completed')
  expect(db.getDispatchContextById(receipt.dispatchId!)?.status).toBe('completed')
  const reported = readPegolottiNativeDelegationStatus(runtime, {
    profileId: 'restaurant',
    kind: 'stock-delegation',
    runId: receipt.runId,
    taskId: receipt.taskId,
    dispatchId: receipt.dispatchId!,
    senderSessionId: createOrcaSessionId(() => COORDINATOR),
    recipientSessionId: createOrcaSessionId(() => PEER_CHAT)
  })
  expect(reported).toMatchObject({ taskStatus: 'completed', dispatchStatus: 'completed' })
  expect(JSON.parse(reported!.result!)).toEqual({ article: 'Farine', solde: 12.4, unite: 'kg' })
  expect(db.getInbox(100).find((message) => message.type === 'worker_done')).toMatchObject({
    to_handle: `run:${receipt.runId}`,
    body: '{"article":"Farine","solde":12.4,"unite":"kg"}'
  })
})

it('acknowledges a repeated report after settlement so the worker stops', async () => {
  const { receipt, tool, call } = await assignedStockTask()
  expect((await tool.invoke(call)).success).toBe(true)

  const repeated = await tool.invoke({ ...call, callId: 'stock-report-again' })
  expect(repeated.success).toBe(true)
  expect(JSON.parse(repeated.text)).toMatchObject({
    action: 'already-closed',
    taskId: receipt.taskId,
    dispatchId: receipt.dispatchId,
    dispatchStatus: 'completed'
  })
  expect(db.getInbox(100).filter((message) => message.type === 'worker_done')).toHaveLength(1)
})

it('settles its own task for a template assistant without a managed role', async () => {
  const { receipt, tool, call } = await assignedStockTask({
    ...specialist,
    pegolottiManagedRole: undefined,
    templateId: PEGOLOTTI_PRODUCTS_TEMPLATE
  })

  expect((await tool.invoke(call)).success).toBe(true)
  expect(db.getTask(receipt.taskId)?.status).toBe('completed')
  expect(db.getDispatchContextById(receipt.dispatchId!)?.status).toBe('completed')
  expect(db.getInbox(100).find((message) => message.type === 'worker_done')).toMatchObject({
    to_handle: `run:${receipt.runId}`,
    body: '{"article":"Farine","solde":12.4,"unite":"kg"}'
  })
})

it('rolls back settlement, report mail and accepted receipt when authority is withdrawn before commit', async () => {
  const { receipt, tool, call, abort } = await assignedStockTask()
  const settle = db.settleWorkerReportInTransaction.bind(db)
  const interruptedSettlement = vi
    .spyOn(db, 'settleWorkerReportInTransaction')
    .mockImplementation((...args) => {
      const result = settle(...args)
      abort.abort()
      return result
    })

  await expect(tool.invoke(call)).rejects.toMatchObject({ name: 'AbortError' })
  expect(db.getTask(receipt.taskId)?.status).toBe('dispatched')
  expect(db.getDispatchContextById(receipt.dispatchId!)?.status).toBe('dispatched')
  expect(db.getInbox(100).filter((message) => message.type === 'worker_done')).toEqual([])
  interruptedSettlement.mockRestore()
  expect((await tool.invoke({ ...call, signal: new AbortController().signal })).success).toBe(true)
  expect(db.getTask(receipt.taskId)?.status).toBe('completed')
  expect(db.getDispatchContextById(receipt.dispatchId!)?.status).toBe('completed')
  expect(db.getInbox(100).find((message) => message.type === 'worker_done')).toMatchObject({
    to_handle: `run:${receipt.runId}`,
    body: '{"article":"Farine","solde":12.4,"unite":"kg"}'
  })
})

it('accepts a worker’s own report after the inherited delegating call has ended', async () => {
  const { receipt, tool, call } = await assignedStockTask()
  let delegatingCallActive = true
  const delegatingCallEnded = Promise.withResolvers<void>()
  const reported = withPegolottiDatabaseAuthority(
    () => {
      if (!delegatingCallActive) {
        throw new Error('The delegating call ended')
      }
    },
    async () => {
      await delegatingCallEnded.promise
      return tool.invoke(call)
    }
  )
  delegatingCallActive = false
  delegatingCallEnded.resolve()

  expect((await reported).success).toBe(true)
  expect(db.getTask(receipt.taskId)?.status).toBe('completed')
  expect(db.getDispatchContextById(receipt.dispatchId!)?.status).toBe('completed')
  expect(db.getInbox(100).find((message) => message.type === 'worker_done')).toMatchObject({
    to_handle: `run:${receipt.runId}`,
    body: '{"article":"Farine","solde":12.4,"unite":"kg"}'
  })
})

it('records a worker’s question for its run without a shell and leaves its task open', async () => {
  const { receipt, call } = await assignedStockTask()
  const origin = { sessionId: call.sessionId, workspaceId: call.workspaceId, fence: call.fence }
  const question = guardPegolottiCodexTool(
    {
      descriptor: { name: 'question_coordinateur', description: '', inputSchema: {} },
      invoke: (asked) => askPegolottiConnectorCoordinator(runtime, origin, asked, () => true)
    },
    origin,
    runtime
  )

  const asked = await question.invoke({
    ...call,
    callId: 'stock-question',
    arguments: { question: 'Le minimum est-il par article ou par commande ?' }
  })

  expect(asked.success).toBe(true)
  const { questionId, pending } = JSON.parse(asked.text)
  expect(pending).toBe(true)
  expect(db.getQuestion(questionId)).toMatchObject({
    status: 'pending',
    dispatch_id: receipt.dispatchId
  })
  expect(db.getInbox(100).find((message) => message.id === questionId)).toMatchObject({
    type: 'question',
    to_handle: `run:${receipt.runId}`
  })
  expect(db.getTask(receipt.taskId)?.status).toBe('dispatched')
})
