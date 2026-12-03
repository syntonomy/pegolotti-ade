import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { PEGOLOTTI_BASKET_PLANNING_TEMPLATE } from '../../shared/bots/bot-template-catalog/pegolotti'
import { PEGOLOTTI_MCP_NAME } from '../../shared/pegolotti-supplier-chat'
import { makeTestBot } from '../bots/bot.test-fixture'
import { registerPegolottiPurchasingTools } from '../bots/pegolotti-purchasing-tools'
import { attachParams } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-chat-coordinator-fake-codex-fixture'
import {
  COORDINATOR,
  PEER_CHAT,
  WAIT,
  call,
  connectionFor,
  db,
  host,
  root,
  runtime,
  settleTurn,
  turnText
} from '../runtime/orchestration/terminal-authority/structured-sessions/structured-chat-coordinator-mail-rig.test-fixture'
import { resolveOrchestrationSessionCaller } from '../runtime/rpc/orchestration/callers/orchestration-session-caller'
import { orchestrationRequest } from '../runtime/rpc/orchestration/callers/session.test-fixture'
import { pegolottiBasketCalculation, pegolottiBasketSuppliers } from './basket-calculation'
import { PegolottiService } from './index'
import { delegatePegolottiPurchasingPreparation } from './pegolotti-purchasing-delegation'
import type { SupplierAdapter } from './supplier-adapter'
import { SupplierStorage } from './supplier-storage'

it('delegates the saved revision to Achats and returns the verified quote receipt through native worker_done', async () => {
  const principal = makeTestBot({
    id: 'principal',
    name: 'Assistant Pegolotti',
    folderWorkspaceId: 'principal-home',
    agent: 'codex',
    pegolottiManagedRole: 'main-assistant',
    chatSessionId: COORDINATOR
  })
  const specialist = makeTestBot({
    id: 'achats',
    name: 'Agent Achats',
    folderWorkspaceId: 'achats-home',
    agent: 'codex',
    permissionMode: 'ask',
    templateId: PEGOLOTTI_BASKET_PLANNING_TEMPLATE,
    pegolottiManagedRole: 'purchasing',
    chatSessionId: PEER_CHAT
  })
  const activeBots = vi
    .spyOn(runtime.bots, 'list')
    .mockReturnValue([principal, { ...specialist, paused: true }])
  vi.spyOn(runtime.bots, 'enabled').mockReturnValue(true)
  const adapter: SupplierAdapter = {
    id: 'metro',
    name: 'METRO',
    description: 'Recette',
    verifyAccount: async () => 'fixture-account',
    readDispatchOffer: async (_account, product) => ({
      product,
      stockPacks: 3,
      vatRate: 5.5,
      availableOn: null,
      deliveryOn: null,
      validThrough: null
    })
  }
  const directory = join(root, 'purchasing-fixture')
  const service = new PegolottiService(directory, [adapter])
  const mcp = new McpServer({ name: PEGOLOTTI_MCP_NAME, version: '1.0.0' })
  const client = new Client({ name: 'purchasing-journey', version: '1.0.0' })
  const [clientLink, serverLink] = InMemoryTransport.createLinkedPair()
  try {
    const storage = new SupplierStorage(directory, [adapter])
    storage.bindAccount('metro', 'fixture-account')
    const { scanId } = storage.catalogueProducts.begin('metro')
    storage.catalogueProducts.commitPage('metro', scanId, {
      products: [
        {
          id: 'farine-5kg',
          name: 'Farine 5 kg',
          reference: 'FA5',
          packaging: '5 kg',
          amountCents: 1500,
          taxBasis: 'HT',
          availability: 'available'
        }
      ],
      nextCursor: null
    })
    const product = await service.restaurantStore.createProduct({ name: 'Farine', unit: 'kg' })
    await service.restaurantStore.linkOffer({
      productId: product.id,
      supplierId: 'metro',
      supplierProductId: 'farine-5kg',
      kind: 'exact',
      quantityPerPack: 5
    })
    await service.basketDraft.save({
      needs: [{ productId: product.id, quantity: 10, maximumQuantity: 10 }],
      terms: []
    })
    const prepare = pegolottiBasketCalculation(service)
    const authority = { isCurrent: () => true }
    const readPreparation = async () => {
      const { revision, draft } = await prepare.readSavedDraft(authority)
      return {
        revision,
        hasNeeds: draft.needs.length > 0,
        suppliers: await pegolottiBasketSuppliers(draft, service.restaurantStore)
      }
    }
    const before = await readPreparation()
    expect(before.suppliers).toEqual(['metro'])

    const surface = { callerKey: 'pego-test-surface' }
    const origin = attachParams(COORDINATOR, root, principal.folderWorkspaceId)
    expect(await host.attach(surface, origin)).toMatchObject({ ok: true })
    await host.setSessionTabVisibility(COORDINATOR, true)
    expect(
      await host.create(surface, attachParams(PEER_CHAT, root, specialist.folderWorkspaceId))
    ).toMatchObject({ ok: true })
    await host.setSessionTabVisibility(PEER_CHAT, true)
    const { caller } = await resolveOrchestrationSessionCaller(
      runtime,
      orchestrationRequest('orchestration.dispatch', {}, { sessionId: COORDINATOR }),
      undefined,
      'from'
    )
    if (!caller || caller.kind === 'peer') {
      throw new Error('The fixture requires an admitted principal chat.')
    }
    const delegate = async (draftRevision = before.revision) => {
      const revision = service.storageRevision()
      const preparation = await readPreparation()
      return delegatePegolottiPurchasingPreparation(
        {
          runtime,
          profileId: 'restaurant',
          isCurrentProfile: () => true,
          hasSupplier: (id) => id === 'metro',
          readPreparation: () => {
            if (service.storageRevision() !== revision) {
              throw new Error('La préparation enregistrée a changé.')
            }
            return preparation
          }
        },
        { caller, recipientBotId: specialist.id, requestId: 'purchasing-1', draftRevision }
      )
    }
    await expect(delegate()).rejects.toThrow('L’Agent Achats est indisponible dans ce profil.')
    expect(db.getCurrentRunForCoordinator(caller)).toBeUndefined()
    activeBots.mockReturnValue([principal, specialist])
    await expect(delegate('obsolete-revision')).rejects.toThrow(
      'La préparation enregistrée a changé'
    )

    const dispatched = delegate()
    const worker = await vi.waitFor(() => {
      const connection = connectionFor(PEER_CHAT)
      expect(connection.turns).toHaveLength(1)
      return connection
    }, WAIT)
    const task = worker.turns[0]!
    const prompt = turnText(task)
    expect(prompt).toContain(
      `calculer_preparation_commande et ${JSON.stringify({ revision: before.revision })}`
    )
    worker.handlers.onNotification?.('turn/started', { turn: { id: 'turn-1' } })
    worker.handlers.onNotification?.('item/completed', {
      item: {
        type: 'userMessage',
        id: 'accepted-task',
        clientId: task.clientUserMessageId,
        content: [{ type: 'text', text: prompt }]
      }
    })
    await host.flushStreamedEvents(PEER_CHAT)
    const receipt = await dispatched
    expect(receipt).toMatchObject({ taskStatus: 'dispatched', recipientSessionId: PEER_CHAT })
    expect(await delegate()).toEqual(receipt)

    registerPegolottiPurchasingTools(
      mcp,
      () => service,
      (id) => id === 'metro',
      'restaurant'
    )
    await mcp.connect(serverLink)
    await client.connect(clientLink)
    const quote = await client.callTool({
      name: 'calculer_preparation_commande',
      arguments: { revision: before.revision }
    })
    expect(quote.isError).toBeUndefined()
    const [content] = quote.content as [{ text: string }]
    const result = JSON.parse(content.text)
    expect(await service.basketDraft.receipts.read(result.receiptId, before.revision)).toEqual({
      status: 'matched',
      receipt: result
    })
    expect(await service.basketDraft.carts.read()).toBeNull()

    const report = JSON.stringify({ receiptId: result.receiptId, status: result.result.status })
    await expect(
      call(
        'orchestration.send',
        {
          type: 'worker_done',
          subject: 'Préparation Mon magasin',
          body: report,
          payload: JSON.stringify({
            taskId: receipt.taskId,
            dispatchId: receipt.dispatchId,
            outcome: 'succeeded'
          })
        },
        { sessionId: PEER_CHAT }
      )
    ).resolves.toMatchObject({ lifecycle: { action: 'completed' } })
    await settleTurn(PEER_CHAT, 0)
    const main = connectionFor(COORDINATOR)
    await vi.waitFor(() => expect(main.turns).toHaveLength(1), WAIT)
    expect(turnText(main.turns[0]!)).toContain(report)
    expect(db.getTask(receipt.taskId)).toMatchObject({ status: 'completed' })
    await settleTurn(COORDINATOR, 0)
  } finally {
    await client.close()
    await mcp.close()
    service.stop()
  }
})
