import { expect, it, vi } from 'vitest'
import { isAdmissibleAgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-schemas'
import { itemBlocks } from '../../../../shared/agent-session/view/structured-agent-session-item-blocks'
import type { StructuredAgentSessionEventSink } from '../../../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import type { CodexStructuredDynamicTool } from '../tools/codex-structured-dynamic-tool'
import {
  acquireReadyCodexForTest,
  adapterFor,
  fakeCodex,
  identityFor,
  THREAD_ID
} from './codex-structured-session-adapter-fixture'

const descriptor = {
  name: 'deleguer_analyse_factures',
  description: 'Demande une consultation à l’Agent Factures.',
  inputSchema: {
    type: 'object',
    properties: { fournisseur: { type: 'string' } },
    required: ['fournisseur'],
    additionalProperties: false
  }
}
const refused = { success: false, contentItems: [] }
const completed = {
  success: true,
  contentItems: [{ type: 'inputText', text: 'Tâche enregistrée.' }]
}
type Connection = ReturnType<typeof fakeCodex>['connections'][number]

function startTurn(connection: Connection) {
  connection.handlers.onNotification?.('turn/started', {
    threadId: THREAD_ID,
    turn: { id: 'turn-current', status: 'inProgress' }
  })
}

function toolCall(connection: Connection, id: number, overrides: Record<string, unknown> = {}) {
  connection.handlers.onServerRequest?.({
    id,
    method: 'item/tool/call',
    params: {
      threadId: THREAD_ID,
      turnId: 'turn-current',
      callId: 'call-invoices',
      namespace: null,
      tool: descriptor.name,
      arguments: { fournisseur: 'metro' },
      ...overrides
    }
  })
}

const nativeIdentity = { ...identityFor('session-1'), hostId: 'local' }
const start = (adapter: ReturnType<typeof adapterFor>, fence = 7) =>
  acquireReadyCodexForTest(adapter, { identity: nativeIdentity, fence, spawnToken: 'spawn-9' })

it('declares a scoped provider tool and admits only an active matching native call', async () => {
  const codex = fakeCodex()
  const invoke = vi.fn<CodexStructuredDynamicTool['invoke']>().mockResolvedValue({
    success: true,
    text: 'Tâche enregistrée.'
  })
  const adapter = adapterFor(codex, {}, [], {
    dynamicToolForSession: () => ({ descriptor, invoke })
  })
  await start(adapter)
  const connection = codex.connections[0]!
  expect(connection.calls.find(({ method }) => method === 'thread/start')?.params).toMatchObject({
    dynamicTools: [{ type: 'function', ...descriptor }]
  })

  toolCall(connection, 1)
  startTurn(connection)
  toolCall(connection, 2, { threadId: 'thread-another' })
  toolCall(connection, 3, { tool: 'unknown' })
  toolCall(connection, 4, { callId: '' })
  toolCall(connection, 5)
  toolCall(connection, 6, { arguments: { fournisseur: 'bullays' } })
  toolCall(connection, 7)

  await vi.waitFor(() => expect(connection.replies).toContainEqual({ id: 7, result: completed }))
  expect(connection.replies).toEqual([
    { id: 1, result: refused },
    { id: 2, result: refused },
    { id: 3, result: refused },
    { id: 4, result: refused },
    { id: 6, result: refused },
    { id: 5, result: completed },
    { id: 7, result: completed }
  ])
  expect(invoke.mock.calls).toEqual([
    [
      expect.objectContaining({
        sessionId: 'session-1',
        workspaceId: 'ws-1',
        fence: 7,
        acquisitionGeneration: 'generation-1',
        threadId: THREAD_ID,
        turnId: 'turn-current',
        callId: 'call-invoices',
        arguments: { fournisseur: 'metro' },
        signal: expect.any(AbortSignal)
      })
    ]
  ])
  await adapter.closeAll()
})

it('attests both provider tools while refusing a call identifier reused for another tool', async () => {
  const codex = fakeCodex()
  const invoiceResponse = { success: true, text: 'Factures confiées.' }
  const purchaseResponse = { success: true, text: 'Achats confiés.' }
  const invoice = vi.fn().mockResolvedValue(invoiceResponse)
  const purchase = vi.fn().mockResolvedValue(purchaseResponse)
  const purchaseDescriptor = { ...descriptor, name: 'deleguer_preparation_achats' }
  const adapter = adapterFor(codex, {}, [], {
    dynamicToolForSession: () => [
      { descriptor, invoke: invoice },
      { descriptor: purchaseDescriptor, invoke: purchase }
    ]
  })
  try {
    await start(adapter)
    const connection = codex.connections[0]!
    expect(connection.calls.find(({ method }) => method === 'thread/start')?.params).toMatchObject({
      dynamicTools: [
        { type: 'function', ...descriptor },
        { type: 'function', ...purchaseDescriptor }
      ]
    })
    startTurn(connection)
    toolCall(connection, 31)
    toolCall(connection, 32, { tool: purchaseDescriptor.name })
    toolCall(connection, 33, { callId: 'call-purchasing', tool: purchaseDescriptor.name })
    await vi.waitFor(() => expect(connection.replies).toHaveLength(3))
    expect(connection.replies).toEqual(
      expect.arrayContaining([
        {
          id: 31,
          result: {
            success: true,
            contentItems: [{ type: 'inputText', text: 'Factures confiées.' }]
          }
        },
        { id: 32, result: refused },
        {
          id: 33,
          result: { success: true, contentItems: [{ type: 'inputText', text: 'Achats confiés.' }] }
        }
      ])
    )
    expect(invoice).toHaveBeenCalledTimes(1)
    expect(purchase).toHaveBeenCalledTimes(1)
  } finally {
    await adapter.closeAll()
  }
})

it.each([
  {
    name: 'confier_suivi_factures',
    kind: 'invoice-delegation',
    scope: { supplierId: 'metro' },
    forgedScope: { supplierId: 'bullays' }
  },
  {
    name: 'deleguer_preparation_achats',
    kind: 'basket-delegation',
    scope: { profileId: 'local-default', draftRevision: 'a'.repeat(64) },
    forgedScope: { profileId: 'other-profile' }
  },
  {
    name: 'deleguer_preparation_achats',
    kind: 'basket-supplier-access',
    scope: {
      profileId: 'local-default',
      proposalId: '7a26de6c-1f89-433c-9b3c-b1a213de7448',
      draftRevision: 'a'.repeat(64),
      expiresAt: 1_700_000_600_000,
      suppliers: [{ supplierId: 'metro', supplierName: 'METRO' }]
    },
    forgedScope: { profileId: 'other-profile' }
  },
  {
    name: 'demander_connecteur_fournisseur',
    kind: 'connector-request',
    scope: {
      profileId: 'local-default',
      name: 'Comptoir de recette',
      agent: 'started',
      task: { runId: 'run_345abc981234', taskId: 'task_1234567890ab', status: 'dispatched' }
    },
    forgedScope: { profileId: 'other-profile' }
  }
])(
  'persists the $name receipt for the exact locally answered call only',
  async ({ name, kind, scope, forgedScope }) => {
    const receipt =
      kind === 'connector-request' || kind === 'basket-supplier-access'
        ? { ...scope, kind }
        : {
            ...scope,
            runId: 'run_345abc981234',
            taskId: 'task_1234567890ab',
            taskStatus: 'dispatched',
            dispatchId: 'ctx_a1cdef123456',
            dispatchStatus: 'dispatched',
            recipientSessionId: '01d5452f-b2e8-4c40-bdb8-919695c3301a'
          }
    const answer = JSON.stringify(receipt)
    const codex = fakeCodex()
    const appendItem = vi.fn<StructuredAgentSessionEventSink['appendItem']>()
    const adapter = adapterFor(codex, {}, [], {
      dynamicToolForSession: () => ({
        descriptor: { ...descriptor, name },
        invoke: async () => ({ success: true, text: answer })
      })
    })
    await acquireReadyCodexForTest(adapter, {
      identity: nativeIdentity,
      fence: 7,
      spawnToken: 'spawn-9',
      events: { appendItem, appendTombstone: () => {}, publish: () => {} }
    })
    const connection = codex.connections[0]!
    startTurn(connection)
    toolCall(connection, 10, { tool: name })
    await vi.waitFor(() =>
      expect(connection.replies).toContainEqual({
        id: 10,
        result: { success: true, contentItems: [{ type: 'inputText', text: answer }] }
      })
    )
    const emitResult = (id: string, text: string) =>
      connection.handlers.onNotification?.('item/completed', {
        threadId: THREAD_ID,
        turnId: 'turn-current',
        item: {
          type: 'dynamicToolCall',
          id,
          tool: name,
          namespace: null,
          status: 'completed',
          success: true,
          contentItems: [{ type: 'inputText', text }]
        }
      })
    emitResult('forged-call', answer)
    emitResult('call-invoices', JSON.stringify({ ...receipt, ...forgedScope }))

    const projected = appendItem.mock.calls
      .map(([, body]) => body)
      .filter((body) => body.kind === 'tool-call')
      .map((body, index) => {
        const item: unknown = JSON.parse(
          JSON.stringify({
            itemId: `row-${index}`,
            revision: 1,
            sequence: index + 1,
            observedAt: 1_700_000_000_000,
            body
          })
        )
        if (!isAdmissibleAgentJournalRenderItem(item)) {
          throw new Error('The native receipt could not be restored')
        }
        return itemBlocks(item)
      })
    expect(projected[0]?.blocks[1]).toMatchObject({ type: 'tool-result', output: answer })
    expect(projected[0]?.blocks[1]).not.toHaveProperty('pegolottiSupplierResult')
    expect(projected[1]?.blocks[1]).toMatchObject({
      type: 'tool-result',
      pegolottiSupplierResult: { ...receipt, kind }
    })
    await adapter.closeAll()
  }
)

it('aborts an old connection’s invocation when the native acquisition changes', async () => {
  const codex = fakeCodex()
  let firstSignal: AbortSignal | undefined
  const firstReply = Promise.withResolvers<{ success: boolean; text: string }>()
  const invoke = vi.fn<CodexStructuredDynamicTool['invoke']>().mockImplementation((call) => {
    if (call.fence === 7) {
      firstSignal = call.signal
      return firstReply.promise
    }
    return Promise.resolve({ success: true, text: 'Tâche enregistrée.' })
  })
  const adapter = adapterFor(codex, {}, [], {
    dynamicToolForSession: () => ({ descriptor, invoke })
  })
  await start(adapter)
  const old = codex.connections[0]!
  startTurn(old)
  toolCall(old, 11)
  await vi.waitFor(() => expect(firstSignal?.aborted).toBe(false))

  await start(adapter, 8)
  expect(firstSignal?.aborted).toBe(true)
  firstReply.resolve({ success: true, text: 'Résultat de l’ancienne connexion' })
  toolCall(old, 12, { callId: 'stale-call' })

  const next = codex.connections[1]!
  startTurn(next)
  toolCall(next, 13)
  await vi.waitFor(() => expect(next.replies).toContainEqual({ id: 13, result: completed }))
  expect(old.replies).toEqual([])
  expect(invoke).toHaveBeenLastCalledWith(
    expect.objectContaining({
      fence: 8,
      acquisitionGeneration: 'generation-2',
      callId: 'call-invoices'
    })
  )
  await adapter.closeAll()
})

it('leaves the resume wire compatible and handles only persisted calls from its live thread', async () => {
  const codex = fakeCodex()
  const pending = Promise.withResolvers<{ success: boolean; text: string }>()
  const invoke = vi.fn<CodexStructuredDynamicTool['invoke']>().mockReturnValue(pending.promise)
  const adapter = adapterFor(codex, { resumeThreadId: THREAD_ID }, [], {
    dynamicToolForSession: () => ({ descriptor, invoke })
  })
  await start(adapter)
  const connection = codex.connections[0]!
  expect(
    connection.calls.find(({ method }) => method === 'thread/resume')?.params
  ).not.toHaveProperty('dynamicTools')
  expect(connection.calls.some(({ method }) => method === 'thread/start')).toBe(false)
  startTurn(connection)
  toolCall(connection, 21)
  await vi.waitFor(() => expect(invoke).toHaveBeenCalled())
  const signal = invoke.mock.calls[0]![0].signal
  connection.handlers.onNotification?.('turn/completed', {
    threadId: THREAD_ID,
    turn: { id: 'turn-current', status: 'interrupted' }
  })
  expect(signal.aborted).toBe(true)
  pending.resolve({ success: true, text: 'Appel interrompu' })
  toolCall(connection, 22)
  await Promise.resolve()
  expect(connection.replies).toEqual([{ id: 22, result: refused }])
  await adapter.closeAll()
})
