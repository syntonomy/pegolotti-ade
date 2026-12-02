import { expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { pegolottiAssistantTurnView } from './pegolotti-assistant-turn-view'

const profileId = 'restaurant-one'

function row(
  sequence: number,
  tool: string,
  input: unknown,
  result: unknown,
  turnItemId = 'turn-item',
  server = 'pegolotti_ade'
): AgentJournalRenderItem {
  return {
    itemId: `tool-${sequence}`,
    sequence,
    revision: 1,
    observedAt: sequence,
    body: {
      kind: 'tool-call',
      name: tool,
      mcpIdentity: { server, tool },
      state: 'completed',
      input,
      pegolottiSupplierResult: result
    },
    turnScope: { kind: 'turn', turnItemId }
  }
}

function invoiceWidget(sequence: number, supplierId = 'metro', turnItemId = 'turn-item') {
  return row(
    sequence,
    'lister_factures_fournisseur',
    { fournisseur: supplierId },
    { kind: 'invoices', supplierId, total: 0, invoices: [] },
    turnItemId
  )
}

function openInvoices(
  sequence: number,
  motif: 'widget-indisponible' | 'demande-explicite',
  supplierId = 'metro'
) {
  return row(
    sequence,
    'ouvrir_interface_pegolotti',
    { ecran: 'invoices', fournisseur: supplierId, motif },
    { kind: 'assistant-view', profileId, destination: 'invoices', supplierId, motif }
  )
}

const view = (items: AgentJournalRenderItem[], currentProfile = profileId) =>
  pegolottiAssistantTurnView(items, 'turn-item', currentProfile)

it('uses the chat widget without requesting any workspace navigation', () => {
  expect(view([invoiceWidget(1)])).toBeUndefined()
})

it('prefers the matching widget over fallback even if it arrived after the navigation receipt', () => {
  const pending = openInvoices(1, 'widget-indisponible')
  expect(view([pending])?.hasWidget).toBe(false)
  expect(view([pending, invoiceWidget(2)])?.hasWidget).toBe(true)
})

it('keeps fallback available for a different supplier or a widget from a previous turn', () => {
  const pending = openInvoices(3, 'widget-indisponible')
  const candidate = view([
    invoiceWidget(1, 'bullays'),
    invoiceWidget(2, 'metro', 'earlier'),
    pending
  ])
  expect(candidate).toMatchObject({
    request: { view: { destination: 'invoices', supplierId: 'metro' }, explicit: false },
    hasWidget: false
  })
})

it('keeps the requested period and ignores a widget for another period', () => {
  const october = { from: '2026-10-01', to: '2026-10-31' }
  const pending = row(
    1,
    'ouvrir_interface_pegolotti',
    { ecran: 'invoices', fournisseur: 'metro', motif: 'widget-indisponible', filtres: october },
    {
      kind: 'assistant-view',
      profileId,
      destination: 'invoices',
      supplierId: 'metro',
      motif: 'widget-indisponible',
      filters: october
    }
  )
  const invoiceWidgetFor = (sequence: number, from: string, to: string) =>
    row(
      sequence,
      'lister_factures_fournisseur',
      { fournisseur: 'metro', depuis: from, jusqua: to },
      { kind: 'invoices', supplierId: 'metro', total: 0, invoices: [], filters: { from, to } }
    )
  expect(view([pending, invoiceWidgetFor(2, '2026-11-01', '2026-11-30')])).toMatchObject({
    request: { view: { filters: october } },
    hasWidget: false
  })
  expect(view([pending, invoiceWidgetFor(3, october.from, october.to)])?.hasWidget).toBe(true)
  const unfiltered = openInvoices(4, 'widget-indisponible')
  expect(view([unfiltered, invoiceWidgetFor(5, october.from, october.to)])?.hasWidget).toBe(true)
})

it('honors a requested screen even if a widget is already available in the same chat turn', () => {
  const explicit = openInvoices(2, 'demande-explicite')
  const fallback = openInvoices(3, 'widget-indisponible', 'bullays')
  expect(view([invoiceWidget(1), explicit, fallback])).toMatchObject({
    request: { item: { itemId: 'tool-2' }, explicit: true },
    hasWidget: false
  })
})

it('ignores navigation receipts issued by a child agent, a different tool server, or another profile', () => {
  const explicit = openInvoices(1, 'demande-explicite')
  expect(view([{ ...explicit, agentId: 'subagent-one' }])).toBeUndefined()
  expect(view([explicit], 'another-restaurant')).toBeUndefined()
  const otherServer = row(
    2,
    'ouvrir_interface_pegolotti',
    { ecran: 'invoices', fournisseur: 'metro', motif: 'demande-explicite' },
    {
      kind: 'assistant-view',
      profileId,
      destination: 'invoices',
      supplierId: 'metro',
      motif: 'demande-explicite'
    },
    'turn-item',
    'other_server'
  )
  expect(view([otherServer])).toBeUndefined()
})
