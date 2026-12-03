import { expect, it, vi } from 'vitest'
import { readPegolottiStockDelegationChatResult } from '../../shared/pegolotti-supplier-chat'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { pegolottiCodexStockTool } from './pegolotti-codex-stock-tool'

const fixtures = vi.hoisted(() => ({
  origin: vi.fn(),
  access: vi.fn(),
  service: vi.fn(),
  prepare: vi.fn(),
  ensure: vi.fn(),
  dispatch: vi.fn()
}))

vi.mock('./pegolotti-codex-principal-origin', () => ({
  pegolottiPrincipalToolOrigin: fixtures.origin
}))
vi.mock('./pegolotti-commercial-extension-access', () => ({
  requirePegolottiCommercialAccess: fixtures.access
}))
vi.mock('./pegolotti-profile-service', () => ({ getPegolottiServiceForProfile: fixtures.service }))
vi.mock('./pegolotti-assistant-provisioning', () => ({ prepareStocksAssistant: fixtures.prepare }))
vi.mock('../bots/bot-chat-session', () => ({
  runtimeBotChats: () => ({ ensure: fixtures.ensure })
}))
vi.mock('../pegolotti/pegolotti-stock-delegation', () => ({
  delegatePegolottiStockReport: fixtures.dispatch
}))

it('requires the enabled stock module and an exact article before dispatching a stock report', async () => {
  const product = { id: '1dd05fc7-a9f4-4340-a080-22b783f5d3d2', name: 'Farine', unit: 'kg' }
  const alternative = { id: '2681ab36-ba3c-4d2c-8cc8-331eb2d85a1d', name: 'Farine', unit: 'piece' }
  const inventory = vi.fn(() => ({ productId: product.id, name: product.name, revision: 0 }))
  fixtures.service.mockReturnValue({
    restaurantStore: { listProducts: () => [product, alternative] },
    commercialModules: { readInventory: inventory }
  })
  const caller = { sessionId: 'owner-session' }
  fixtures.origin.mockReturnValue({
    profileId: 'restaurant',
    principal: () => ({ name: 'Assistant Pegolotti' }),
    call: () => ({ isCurrent: () => true, requestId: 'stock-request', caller: async () => caller })
  })
  fixtures.access.mockRejectedValueOnce(new Error('Extension inactive')).mockResolvedValue(() => {})
  fixtures.prepare.mockResolvedValue({ id: 'stock-bot', name: 'Agent Stocks', paused: false })
  fixtures.dispatch.mockResolvedValue({
    runId: 'run-stock',
    taskId: 'task-stock',
    taskStatus: 'dispatched',
    dispatchId: 'dispatch-stock',
    dispatchStatus: 'dispatched',
    recipientSessionId: '01ac33c1-18b3-46e5-bbd9-24fd99a15160'
  })
  const origin = { sessionId: 'owner-session', workspaceId: 'folder:owner', fence: 1 }
  const tool = pegolottiCodexStockTool({} as OrcaRuntimeService)(origin)!
  const invoke = (article: string) =>
    tool.invoke({
      ...origin,
      acquisitionGeneration: 'acquisition',
      threadId: 'thread',
      turnId: 'turn',
      callId: 'call',
      arguments: { article, historique: true },
      signal: new AbortController().signal
    })

  expect((await invoke(product.id)).success).toBe(false)
  const ambiguous = await invoke('Farine')
  expect(JSON.parse(ambiguous.text)).toEqual({
    status: 'choose-article',
    articles: [product, alternative]
  })
  expect(inventory).not.toHaveBeenCalled()
  expect(fixtures.dispatch).not.toHaveBeenCalled()

  const accepted = await invoke(product.id)
  expect(accepted.success).toBe(true)
  expect(inventory).toHaveBeenCalledExactlyOnceWith(product.id)
  expect(fixtures.dispatch).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ profileId: 'restaurant' }),
    {
      caller,
      requestId: 'stock-request',
      productId: product.id,
      productName: 'Farine',
      history: true,
      recipientBotId: 'stock-bot'
    }
  )
  expect(readPegolottiStockDelegationChatResult(accepted.text)).toMatchObject({
    kind: 'stock-delegation',
    productId: product.id,
    dispatchId: 'dispatch-stock'
  })
})
