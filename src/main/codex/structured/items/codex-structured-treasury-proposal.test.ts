import { expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { itemBlocks } from '../../../../shared/agent-session/view/structured-agent-session-item-blocks'
import { PEGOLOTTI_MCP_NAME } from '../../../../shared/pegolotti-supplier-chat'
import { PEGOLOTTI_PROPOSE_TREASURY_TOOL } from '../../../../shared/pegolotti-treasury-budget'
import { mcpToolCallItem } from './codex-structured-tool-item-translation'

it('projects an exact treasury proposal from the registered call, including zero and an explicit clear', () => {
  const input = { expectedView: 'c'.repeat(64), patch: { availableAmount: null, reserveAmount: 0 } }
  const proposal = { kind: 'treasury-budget-proposal', profileId: 'fixture-restaurant', ...input }
  const tool = {
    type: 'mcpToolCall',
    id: 'exact-treasury-proposal',
    server: PEGOLOTTI_MCP_NAME,
    tool: PEGOLOTTI_PROPOSE_TREASURY_TOOL,
    status: 'completed',
    arguments: input,
    result: { structuredContent: { pegolottiSupplierResult: proposal } }
  }
  const projected = (body: AgentJournalRenderItem['body']) =>
    itemBlocks({ itemId: 'proposal', sequence: 1, revision: 1, observedAt: 1, body })?.blocks.find(
      (block) => block.type === 'tool-result' && block.pegolottiSupplierResult
    )
  const call = mcpToolCallItem(tool).body
  if (call?.kind !== 'tool-call') {
    throw new Error('The host did not record the completed tool call')
  }
  expect(projected(call)).toMatchObject({ pegolottiSupplierResult: proposal })
  expect(mcpToolCallItem({ ...tool, tool: 'lire_budget_tresorerie' }).body).not.toHaveProperty(
    'pegolottiSupplierResult'
  )
  expect(
    mcpToolCallItem({
      ...tool,
      result: { content: [{ type: 'text', text: JSON.stringify(proposal) }] }
    }).body
  ).not.toHaveProperty('pegolottiSupplierResult')
  expect(
    projected({
      ...call,
      input: { ...input, patch: { availableAmount: 0, reserveAmount: 0 } }
    })
  ).toBeUndefined()
})
