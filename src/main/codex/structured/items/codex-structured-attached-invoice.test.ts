import { expect, it } from 'vitest'
import { itemBlocks } from '../../../../shared/agent-session/view/structured-agent-session-item-blocks'
import { PEGOLOTTI_PREPARE_ATTACHED_INVOICE_TOOL } from '../../../../shared/pegolotti-invoice-chat-import'
import { dynamicToolCallItem, mcpToolCallItem } from './codex-structured-tool-item-translation'

it('projects the exact attached PDF only from the accepted local tool result', () => {
  const source = {
    kind: 'invoice-chat-import',
    profileId: 'restaurant-one',
    workspaceId: 'folder:invoices',
    sessionId: '33333333-a2ad-4d86-a9fe-656c3ed44976',
    clientMessageId: 'message-A',
    expectedRevision: 2,
    fileName: 'facture.pdf',
    sourceHash: 'e'.repeat(64)
  }
  const output = JSON.stringify(source)
  const dynamic = {
    type: 'dynamicToolCall',
    id: 'tool-1',
    tool: PEGOLOTTI_PREPARE_ATTACHED_INVOICE_TOOL,
    status: 'completed',
    success: true,
    contentItems: [{ type: 'inputText', text: output }]
  }
  const card = (item: ReturnType<typeof dynamicToolCallItem>) => {
    if (item.body?.kind !== 'tool-call') {
      throw new Error('Expected a native tool call in the journal')
    }
    return itemBlocks({
      itemId: 'tool-1',
      sequence: 3,
      revision: 1,
      observedAt: 1,
      body: item.body
    })?.blocks.find((block) => block.type === 'tool-result' && block.pegolottiSupplierResult)
  }
  expect(card(dynamicToolCallItem(dynamic, output))).toMatchObject({
    pegolottiSupplierResult: source
  })
  expect(card(dynamicToolCallItem(dynamic))).toBeUndefined()
  expect(
    card(dynamicToolCallItem(dynamic, JSON.stringify({ ...source, path: 'unknown.pdf' })))
  ).toBeUndefined()
  expect(
    card(
      mcpToolCallItem({
        type: 'mcpToolCall',
        id: 'tool-2',
        server: 'pegolotti_ade',
        tool: PEGOLOTTI_PREPARE_ATTACHED_INVOICE_TOOL,
        status: 'completed',
        result: { structuredContent: { pegolottiSupplierResult: source } }
      })
    )
  ).toBeUndefined()
})
