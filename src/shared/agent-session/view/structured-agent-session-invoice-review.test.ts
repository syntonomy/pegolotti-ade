import { expect, it } from 'vitest'
import { PEGOLOTTI_MCP_NAME } from '../../pegolotti-supplier-chat'
import type { AgentJournalRenderItem } from '../journal/agent-session-journal-types'
import { itemBlocks } from './structured-agent-session-item-blocks'

it('projects invoice evidence only from the native tool call for the same exact document', () => {
  const evidence = {
    kind: 'invoice-review',
    status: 'ineligible',
    profileId: 'restaurant-one',
    supplierId: 'metro',
    invoiceId: 'invoice-47'
  }
  const call = {
    kind: 'tool-call',
    name: `${PEGOLOTTI_MCP_NAME}/relire_facture_fournisseur`,
    state: 'completed',
    input: { fournisseur: 'metro', facture: 'invoice-47' },
    mcpIdentity: { server: PEGOLOTTI_MCP_NAME, tool: 'relire_facture_fournisseur' },
    pegolottiSupplierResult: evidence
  } satisfies AgentJournalRenderItem['body']
  const project = (body: AgentJournalRenderItem['body']) =>
    itemBlocks({
      itemId: 'native-review',
      sequence: 5,
      revision: 1,
      observedAt: 1,
      body
    })?.blocks.find((block) => block.type === 'tool-result')

  expect(project(call)).toMatchObject({ pegolottiSupplierResult: evidence })
  expect(
    project({ ...call, input: { fournisseur: 'metro', facture: 'other-invoice' } })
  ).toBeUndefined()
  expect(
    project({ ...call, input: { fournisseur: 'bullays', facture: 'invoice-47' } })
  ).toBeUndefined()
  expect(
    project({
      ...call,
      name: `${PEGOLOTTI_MCP_NAME}/lire_facture_fournisseur`,
      mcpIdentity: { server: PEGOLOTTI_MCP_NAME, tool: 'lire_facture_fournisseur' }
    })
  ).toBeUndefined()
})
