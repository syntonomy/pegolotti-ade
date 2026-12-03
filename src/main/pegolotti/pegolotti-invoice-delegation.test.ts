import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { codexProviderHandle } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { PEGOLOTTI_INVOICES_TEMPLATE } from '../../shared/bots/bot-template-catalog/pegolotti'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { makeTestBot } from '../bots/bot.test-fixture'
import Database from '../sqlite/sync-database'
import { resolveOrchestrationSessionCaller } from '../runtime/rpc/orchestration/callers/orchestration-session-caller'
import {
  createSessionCallerHarness,
  orchestrationRequest,
  SESSION_X,
  SESSION_Y,
  sessionRecord,
  type SessionCallerHarness
} from '../runtime/rpc/orchestration/callers/session.test-fixture'
import { delegatePegolottiInvoiceProgress } from './pegolotti-invoice-delegation'
import { supplierInvoiceDelegationAssignments } from './pegolotti-invoice-delegation-store'

const hostRef = vi.hoisted((): { current: unknown } => ({ current: null }))

vi.mock('../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => hostRef.current
}))

const send = vi.fn(async () => ({
  ok: true,
  value: {
    clientMessageId: 'queued-factures',
    queued: { messageId: 'queued-factures', position: 1, state: 'waiting' }
  }
}))

let h: SessionCallerHarness
const principal = makeTestBot({
  id: 'principal',
  folderWorkspaceId: 'principal-home',
  pegolottiManagedRole: 'main-assistant',
  chatSessionId: SESSION_X
})
const recipient = makeTestBot({
  id: 'invoices',
  folderWorkspaceId: 'invoices-home',
  templateId: PEGOLOTTI_INVOICES_TEMPLATE,
  pegolottiManagedRole: 'invoices',
  chatSessionId: SESSION_Y
})

beforeEach(() => {
  h = createSessionCallerHarness(hostRef, () => ({
    present: true,
    sessionIds: [SESSION_X, SESSION_Y]
  }))
  if (!hostRef.current || typeof hostRef.current !== 'object') {
    throw new Error('The fixture requires a structured session host.')
  }
  send.mockClear()
  Object.assign(hostRef.current, { send })
  for (const bot of [principal, recipient]) {
    const session = sessionRecord(bot.chatSessionId!, {
      location: {
        workspaceId: folderWorkspaceKey(bot.folderWorkspaceId),
        workspaceKind: 'folder'
      }
    })
    h.records.set(bot.chatSessionId!, {
      ...session,
      provider: 'codex',
      providerHandleChain: session.providerHandleChain.map((link) => ({
        ...link,
        handle: codexProviderHandle(`thread-${bot.id}`)
      }))
    })
  }
  vi.spyOn(h.runtime.bots, 'enabled').mockReturnValue(true)
  vi.spyOn(h.runtime.bots, 'list').mockReturnValue([principal, recipient])
})

afterEach(() => {
  h.close()
  vi.restoreAllMocks()
})

async function delegationFixture(sessionId = SESSION_X) {
  const { caller } = await resolveOrchestrationSessionCaller(
    h.runtime,
    orchestrationRequest('orchestration.dispatch', {}, { sessionId }),
    undefined,
    'from'
  )
  if (!caller || caller.kind === 'peer') {
    throw new Error('The fixture requires an admitted chat caller.')
  }
  return {
    scope: {
      runtime: h.runtime,
      profileId: 'restaurant',
      isCurrentProfile: () => true,
      hasSupplier: () => true
    },
    request: {
      caller,
      recipientBotId: recipient.id,
      supplierId: 'metro' as const,
      requestId: 'read-1'
    }
  }
}

it('preserves the native task and dispatch when the same request is replayed', async () => {
  const { scope, request } = await delegationFixture()

  const [first, second] = await Promise.all([
    delegatePegolottiInvoiceProgress(scope, request),
    delegatePegolottiInvoiceProgress(scope, request)
  ])

  expect(first).toMatchObject({
    taskStatus: 'dispatched',
    dispatchStatus: 'dispatched',
    recipientSessionId: SESSION_Y
  })
  expect(first.dispatchId).toMatch(/^ctx_[a-f0-9]{12}$/)
  expect(second).toEqual(first)
  expect(await delegatePegolottiInvoiceProgress(scope, request)).toEqual(first)
  expect(h.db.getDispatchContext(first.taskId)).toMatchObject({
    run_id: first.runId,
    creator_orca_session_id: SESSION_X,
    assignee_orca_session_id: SESSION_Y
  })
  expect(send).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      envelope: expect.objectContaining({ sessionId: SESSION_Y }),
      delivery: 'queue-if-active',
      body: expect.objectContaining({
        from: expect.objectContaining({
          orchestration: {
            message: 'task',
            runId: first.runId,
            taskId: first.taskId,
            dispatchId: first.dispatchId
          }
        })
      })
    })
  )
  await expect(
    delegatePegolottiInvoiceProgress(scope, { ...request, supplierId: 'bullays' })
  ).rejects.toMatchObject({ code: 'request_mismatch' })
})

it('keeps one scoped invoice assignment per native dispatch and refuses it after a subject account change', async () => {
  const db = new Database(':memory:')
  try {
    db.exec(`CREATE TABLE suppliers(id TEXT PRIMARY KEY);
      CREATE TABLE supplierAccounts(supplierId TEXT PRIMARY KEY, accountKey TEXT NOT NULL);
      INSERT INTO suppliers VALUES ('metro');
      INSERT INTO supplierAccounts VALUES ('metro', 'invoice-account-one');`)
    const assignments = supplierInvoiceDelegationAssignments((run) => run(db))
    assignments.initialize(db)
    const { scope, request } = await delegationFixture()
    const nativeScope = {
      ...scope,
      recordAssignment: (assignment: Parameters<typeof assignments.record>[1]) => {
        assignments.record('metro', assignment)
      }
    }
    const first = await delegatePegolottiInvoiceProgress(nativeScope, request)
    const second = await delegatePegolottiInvoiceProgress(nativeScope, request)
    expect(second).toEqual(first)
    expect(first.dispatchId).toBeTruthy()
    const reference = {
      profileId: 'restaurant',
      runId: first.runId,
      taskId: first.taskId,
      dispatchId: first.dispatchId!
    }
    expect(assignments.read(reference)).toMatchObject({
      supplierId: 'metro',
      senderSessionId: SESSION_X,
      recipientSessionId: SESSION_Y,
      recipientWorktreeId: folderWorkspaceKey('invoices-home')
    })
    expect(assignments.read({ ...reference, profileId: 'another-restaurant' })).toBeNull()
    db.prepare(
      `UPDATE supplierAccounts SET accountKey = 'invoice-account-two' WHERE supplierId = 'metro'`
    ).run()
    expect(assignments.read(reference)).toBeNull()
  } finally {
    db.close()
  }
})

it('does not bind a run if the originating chat or the recipient lacks authority', async () => {
  const invalid = await delegationFixture(SESSION_Y)
  await expect(delegatePegolottiInvoiceProgress(invalid.scope, invalid.request)).rejects.toThrow(
    'doit venir d’une conversation de l’Assistant Pegolotti'
  )
  expect(h.db.getCurrentRunForCoordinator(invalid.request.caller)).toBeUndefined()

  const { scope, request } = await delegationFixture()
  vi.mocked(h.runtime.bots.list).mockReturnValue([principal, { ...recipient, paused: true }])
  await expect(delegatePegolottiInvoiceProgress(scope, request)).rejects.toThrow(
    'L’Agent Factures est indisponible dans ce profil.'
  )
  expect(h.db.getCurrentRunForCoordinator(request.caller)).toBeUndefined()
})

it('retries a proven failed delivery on the same ready task without duplicating the next dispatch', async () => {
  const { scope, request } = await delegationFixture()
  send.mockRejectedValueOnce(new Error('Delivery failed before the turn.'))

  const failed = await delegatePegolottiInvoiceProgress(scope, request)
  expect(failed).toMatchObject({ taskStatus: 'ready', dispatchStatus: 'failed' })

  const [retry, replay] = await Promise.all([
    delegatePegolottiInvoiceProgress(scope, request),
    delegatePegolottiInvoiceProgress(scope, request)
  ])
  expect(retry).toMatchObject({
    runId: failed.runId,
    taskId: failed.taskId,
    taskStatus: 'dispatched',
    dispatchStatus: 'dispatched'
  })
  expect(retry.dispatchId).not.toBe(failed.dispatchId)
  expect(replay).toEqual(retry)
  expect(h.db.getDispatchContextById(failed.dispatchId!)).toMatchObject({ status: 'failed' })
  expect(h.db.listDispatchIdsCreatedBySession(SESSION_X, 10)).toEqual([
    retry.dispatchId,
    failed.dispatchId
  ])
})
