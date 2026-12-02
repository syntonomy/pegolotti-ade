import { expect, it } from 'vitest'
import { itemBlocks } from '../../../../shared/agent-session/view/structured-agent-session-item-blocks'
import { pegolottiAssistantView } from '../../../../shared/pegolotti-assistant-view'
import { mcpToolCallItem } from './codex-structured-tool-item-translation'

it('projects only a completed, matched ADE MCP view in the active profile', () => {
  const call = {
    type: 'mcpToolCall',
    id: 'tool-1',
    server: 'pegolotti_ade',
    tool: 'ouvrir_interface_pegolotti',
    status: 'completed',
    arguments: { ecran: 'invoices', fournisseur: 'metro' },
    result: {
      structuredContent: {
        pegolottiSupplierResult: {
          kind: 'assistant-view',
          profileId: 'restaurant-one',
          destination: 'invoices',
          supplierId: 'metro'
        }
      }
    }
  }
  const project = (override = {}, profileId = 'restaurant-one') => {
    const { body } = mcpToolCallItem({ ...call, ...override })
    if (body?.kind !== 'tool-call') {
      throw new Error('Expected a native tool call in the journal')
    }
    const row = itemBlocks({ itemId: call.id, sequence: 1, revision: 1, observedAt: 1, body })
    const result = row?.blocks.find((block) => block.type === 'tool-result')
    if (result?.type === 'tool-result' && !result.isError && result.pegolottiSupplierResult) {
      return pegolottiAssistantView(result.pegolottiSupplierResult, profileId)
    }
    return undefined
  }
  expect(project()).toEqual({ destination: 'invoices', supplierId: 'metro' })
  expect(project({}, 'another-restaurant')).toBeUndefined()
  expect(project({ server: 'other_mcp' })).toBeUndefined()
  expect(project({ tool: 'read' })).toBeUndefined()
  expect(project({ arguments: { ecran: 'invoices', fournisseur: 'bullays' } })).toBeUndefined()
  expect(project({ result: { ...call.result, isError: true } })).toBeUndefined()
})
