import { expect, it } from 'vitest'
import { itemBlocks } from '../../../../shared/agent-session/view/structured-agent-session-item-blocks'
import { PEGOLOTTI_DELEGATE_ORDER_REPORT_TOOL } from '../../../../shared/pegolotti-supplier-chat'
import { dynamicToolCallItem, mcpToolCallItem } from './codex-structured-tool-item-translation'

it('shows the order delegation receipt only for the completed local principal tool', () => {
  const receipt = {
    runId: 'commandes-run',
    taskId: 'commandes-task',
    taskStatus: 'dispatched',
    dispatchId: 'commandes-dispatch',
    dispatchStatus: 'dispatched',
    recipientSessionId: '33333333-a2ad-4d86-a9fe-656c3ed44976',
    profileId: 'restaurant-one',
    supplierId: 'metro',
    supplierName: 'METRO',
    orderId: 'order-42'
  }
  const output = JSON.stringify(receipt)
  const dynamic = {
    type: 'dynamicToolCall',
    id: 'tool-1',
    tool: PEGOLOTTI_DELEGATE_ORDER_REPORT_TOOL,
    status: 'completed',
    success: true,
    contentItems: [{ type: 'inputText', text: output }]
  }
  const card = ({ body }: ReturnType<typeof dynamicToolCallItem>) => {
    if (body?.kind !== 'tool-call') {
      throw new Error('Expected a native tool call in the journal')
    }
    return itemBlocks({
      itemId: 'tool-1',
      sequence: 3,
      revision: 1,
      observedAt: 1,
      body
    })?.blocks.find((block) => block.type === 'tool-result' && block.pegolottiSupplierResult)
  }
  expect(card(dynamicToolCallItem(dynamic, output))).toMatchObject({
    pegolottiSupplierResult: { kind: 'order-delegation', ...receipt }
  })
  expect(card(dynamicToolCallItem(dynamic))).toBeUndefined()
  expect(card(dynamicToolCallItem({ ...dynamic, success: false }, output))).toBeUndefined()
  expect(
    card(dynamicToolCallItem(dynamic, JSON.stringify({ ...receipt, orderId: '../42' })))
  ).toBeUndefined()
  expect(
    card(
      mcpToolCallItem({
        type: 'mcpToolCall',
        id: 'tool-2',
        server: 'pegolotti_ade',
        tool: PEGOLOTTI_DELEGATE_ORDER_REPORT_TOOL,
        status: 'completed',
        result: {
          structuredContent: { pegolottiSupplierResult: { kind: 'order-delegation', ...receipt } }
        }
      })
    )
  ).toBeUndefined()
})
