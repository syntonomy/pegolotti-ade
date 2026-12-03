import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { PEGOLOTTI_INVOICES_TEMPLATE } from '../../shared/bots/bot-template-catalog/pegolotti'
import { hasPegolottiSupplierReadAccess } from '../../shared/bots/pegolotti-supplier-access'
import type { PegolottiSupplierId } from '../../shared/pegolotti'
import { PEGOLOTTI_MCP_NAME } from '../../shared/pegolotti-supplier-chat'
import { makeTestBot } from '../bots/bot.test-fixture'
import { registerPegolottiSupplierDocumentTools } from '../bots/pegolotti-supplier-document-tools'
import { pegolottiToolReader } from '../bots/pegolotti-supplier-mcp-access'
import { readTestHostJournal } from '../native-chat/agent-session-journal/journal-observation.test-support'
import { attachParams } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-chat-coordinator-fake-codex-fixture'
import {
  COORDINATOR,
  PEER_CHAT,
  WAIT,
  call,
  codex,
  connectionFor,
  db,
  host,
  root,
  runtime,
  sendUserMessage,
  settleTurn,
  turnText
} from '../runtime/orchestration/terminal-authority/structured-sessions/structured-chat-coordinator-mail-rig.test-fixture'
import { resolveOrchestrationSessionCaller } from '../runtime/rpc/orchestration/callers/orchestration-session-caller'
import { orchestrationRequest } from '../runtime/rpc/orchestration/callers/session.test-fixture'
import { delegatePegolottiInvoiceProgress } from './pegolotti-invoice-delegation'
import { readPegolottiNativeDelegationStatus } from './pegolotti-native-delegation-status'
import { SupplierStorage } from './supplier-storage'

const principal = makeTestBot({
  id: 'principal',
  folderWorkspaceId: 'principal-home',
  agent: 'codex',
  pegolottiManagedRole: 'main-assistant',
  chatSessionId: COORDINATOR
})
const specialist = makeTestBot({
  id: 'invoices',
  folderWorkspaceId: 'factures-home',
  agent: 'codex',
  templateId: PEGOLOTTI_INVOICES_TEMPLATE,
  pegolottiManagedRole: 'invoices',
  chatSessionId: PEER_CHAT
})

async function readLocalProgress() {
  const storage = new SupplierStorage(join(root, 'documents'), [
    { id: 'metro', name: 'METRO', description: '', invoiceImport: 'portal' }
  ])
  storage.importManualInvoices('metro', [
    { fileName: 'fixture.pdf', pdf: Buffer.from('%PDF-1.7\n%%EOF\n') }
  ])
  const server = new McpServer({ name: PEGOLOTTI_MCP_NAME, version: '1.0.0' })
  const service = {
    snapshot: async () => storage.snapshot(),
    supplierInvoiceDocument: async (id: PegolottiSupplierId, invoice: string) =>
      storage.invoice(invoice, id).pdf,
    supplierInvoiceAnalysis: async (...args: Parameters<typeof storage.invoiceAnalysis>) =>
      storage.invoiceAnalysis(...args),
    supplierInvoiceAnalysisProgress: async (
      ...args: Parameters<typeof storage.invoiceAnalysisProgress>
    ) => storage.invoiceAnalysisProgress(...args)
  }
  const read = pegolottiToolReader(
    () => service,
    (supplier) => supplier === 'metro' && hasPegolottiSupplierReadAccess(specialist, supplier)
  )
  registerPegolottiSupplierDocumentTools(server, read, 'restaurant')
  const client = new Client({ name: 'factures-journey', version: '1.0.0' })
  const [clientLink, serverLink] = InMemoryTransport.createLinkedPair()
  try {
    await server.connect(serverLink)
    await client.connect(clientLink)
    return await client.callTool({
      name: 'etat_analyse_factures_fournisseur',
      arguments: { fournisseur: 'metro' }
    })
  } finally {
    await client.close()
    await server.close()
  }
}

it('wakes Factures, keeps one mission through an interrupted turn, and returns its local result to the principal', async () => {
  vi.spyOn(runtime.bots, 'enabled').mockReturnValue(true)
  vi.spyOn(runtime.bots, 'list').mockReturnValue([principal, specialist])
  const surface = { callerKey: 'pego-test-surface' }
  const origin = attachParams(COORDINATOR, root, principal.folderWorkspaceId)
  expect(await host.attach(surface, origin)).toMatchObject({ ok: true })
  await host.setSessionTabVisibility(COORDINATOR, true)
  const target = attachParams(PEER_CHAT, root, specialist.folderWorkspaceId)
  expect(await host.create(surface, target)).toMatchObject({ ok: true })
  await host.setSessionTabVisibility(PEER_CHAT, true)
  expect(host.deps.store.getRecord(PEER_CHAT)?.lease.claimStatus).toBe('released')
  expect(codex.connections).toHaveLength(1)

  const { caller } = await resolveOrchestrationSessionCaller(
    runtime,
    orchestrationRequest('orchestration.dispatch', {}, { sessionId: COORDINATOR }),
    undefined,
    'from'
  )
  if (!caller || caller.kind === 'peer') {
    throw new Error('The fixture requires an admitted principal chat.')
  }
  const delegate = () =>
    delegatePegolottiInvoiceProgress(
      {
        runtime,
        profileId: 'restaurant',
        isCurrentProfile: () => true,
        hasSupplier: (id) => id === 'metro'
      },
      { caller, recipientBotId: specialist.id, requestId: 'factures-1', supplierId: 'metro' }
    )
  const first = delegate()
  const worker = await vi.waitFor(() => {
    const connection = connectionFor(PEER_CHAT)
    expect(connection.turns).toHaveLength(1)
    return connection
  }, WAIT)
  const taskText = turnText(worker.turns[0]!)
  expect(taskText).toContain('etat_analyse_factures_fournisseur avec {"fournisseur":"metro"}')
  worker.handlers.onNotification?.('turn/started', { turn: { id: 'turn-1' } })
  worker.handlers.onNotification?.('item/completed', {
    item: {
      type: 'userMessage',
      id: 'accepted-task',
      clientId: worker.turns[0]!.clientUserMessageId,
      content: [{ type: 'text', text: taskText }]
    }
  })
  await host.flushStreamedEvents(PEER_CHAT)
  const receipt = await first
  expect(receipt).toMatchObject({ taskStatus: 'dispatched', dispatchStatus: 'dispatched' })
  const dispatchId = receipt.dispatchId!
  worker.handlers.onNotification?.('turn/completed', {
    turn: { id: 'turn-1', status: 'interrupted' }
  })
  await host.flushStreamedEvents(PEER_CHAT)

  expect(await delegate()).toEqual(receipt)
  expect(await delegate()).toEqual(receipt)
  expect(worker.turns).toHaveLength(1)
  const specialistJournal = await readTestHostJournal(host, PEER_CHAT)
  expect(specialistJournal.items).toContainEqual(
    expect.objectContaining({
      body: expect.objectContaining({
        kind: 'message',
        from: expect.objectContaining({
          orchestration: {
            message: 'task',
            runId: receipt.runId,
            taskId: receipt.taskId,
            dispatchId
          }
        })
      })
    })
  )

  expect(await sendUserMessage(PEER_CHAT, 'Reprends la consultation des factures.')).toMatchObject({
    ok: true
  })
  await vi.waitFor(() => expect(worker.turns).toHaveLength(2), WAIT)
  const data = await readLocalProgress()
  const result = JSON.stringify({
    supplierId: 'metro',
    stored: 1,
    complete: 0,
    partial: 0,
    unavailable: 0,
    pending: 1,
    reconstructedOrders: 0,
    backlog: { waiting: 1, reprocessing: 0, parked: 0 }
  })
  expect(data.content).toEqual([{ type: 'text', text: result }])

  const report = await call(
    'orchestration.send',
    {
      type: 'worker_done',
      subject: 'Suivi des factures METRO',
      body: result,
      payload: JSON.stringify({ taskId: receipt.taskId, dispatchId, outcome: 'succeeded' })
    },
    { sessionId: PEER_CHAT }
  )
  expect(report).toMatchObject({ lifecycle: { action: 'completed' } })
  await settleTurn(PEER_CHAT, 1)
  const main = connectionFor(COORDINATOR)
  await vi.waitFor(() => expect(main.turns).toHaveLength(1), WAIT)
  expect(turnText(main.turns[0]!)).toContain(result)
  expect(db.getTask(receipt.taskId)).toMatchObject({ status: 'completed' })
  expect(db.getDispatchContextById(dispatchId)).toMatchObject({ status: 'completed' })
  expect(await delegate()).toMatchObject({
    taskId: receipt.taskId,
    dispatchId,
    taskStatus: 'completed'
  })
  vi.mocked(runtime.bots.list).mockReturnValue([
    principal,
    {
      ...specialist,
      id: 'preferred-invoices',
      folderWorkspaceId: 'preferred-factures-home',
      createdAt: specialist.createdAt - 1
    },
    specialist
  ])
  expect(
    readPegolottiNativeDelegationStatus(runtime, {
      profileId: 'restaurant',
      kind: 'invoice-delegation',
      runId: receipt.runId,
      taskId: receipt.taskId,
      dispatchId,
      senderSessionId: createOrcaSessionId(() => COORDINATOR),
      recipientSessionId: createOrcaSessionId(() => PEER_CHAT)
    })
  ).toEqual({
    taskStatus: 'completed',
    dispatchStatus: 'completed',
    worktreeId: 'folder:factures-home',
    result
  })
  await settleTurn(COORDINATOR, 0)
})
