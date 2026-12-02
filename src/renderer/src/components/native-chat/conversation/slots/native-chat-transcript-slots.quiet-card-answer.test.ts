import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatResolvedPrompt } from '../../../../../../shared/native-chat/input/questions/native-chat-resolution-receipt'
import type { NativeChatTurnDiff } from '../../../../../../shared/native-chat/tools/native-chat-turn-diffs'
import { buildNativeChatTranscriptSlots } from './native-chat-transcript-slots'

function row(
  id: string,
  role: NativeChatMessage['role'],
  text: string,
  extra: Partial<NativeChatMessage> = {}
): NativeChatMessage {
  return {
    id,
    role,
    timestamp: 1,
    source: 'transcript',
    blocks: [{ type: 'text', text }],
    ...extra
  }
}

const cardAnswer = (id: string) =>
  row(id, 'user', 'Card google-setup/step answered: done, client', { orcaNotice: 'card-answer' })

function drawnSlots(messages: NativeChatMessage[], showPegolottiSupplierCards = false) {
  let turn: string | undefined
  const turnKeys = messages.map((message) => {
    if (message.role === 'user') {
      turn = message.id
    }
    return turn
  })
  const settled = { startedAt: 0, thinking: false, workedSeconds: 7 }
  return buildNativeChatTranscriptSlots({
    messages,
    showPegolottiSupplierCards,
    turnKeys,
    liveTurnKey: undefined,
    receipts: new Map<string, NativeChatResolvedPrompt>(),
    turnStatuses: {
      active: null,
      completedByTurn: Object.fromEntries(
        messages.filter((m) => m.role === 'user').map((m) => [m.id, settled])
      )
    },
    turnDiffs: new Map<string, NativeChatTurnDiff>(),
    expandedTurnKeys: new Set<string>(),
    isWorking: false,
    lifecycleWorking: false
  }).filter((slot) => slot.kind === 'message')
}

describe('a turn a hidden card answer opened', () => {
  it('draws nothing when the bot ended it with only the quiet marker', () => {
    expect(
      drawnSlots([
        row('u1', 'user', 'Set up Google'),
        row('a1', 'assistant', 'Press Sign in to Google.'),
        cardAnswer('c1'),
        row('a2', 'assistant', 'NO_REPLY')
      ]).map((slot) => slot.message.id)
    ).toEqual(['u1', 'a1'])
  })

  it('keeps each supplier invoice card visible when the tool output folds and the turn ends quietly', () => {
    const slots = drawnSlots(
      [
        cardAnswer('c1'),
        row('tool', 'assistant', '', {
          blocks: [
            {
              type: 'tool-result',
              output: 'Résultat du listing',
              pegolottiSupplierResult: {
                kind: 'invoices',
                total: 1,
                invoices: [
                  {
                    id: 'invoice-1',
                    number: '2026-042',
                    issuedOn: '2026-11-12',
                    totalCents: 4242,
                    currency: 'EUR'
                  }
                ]
              }
            }
          ]
        }),
        row('tool-hfs', 'assistant', '', {
          blocks: [
            {
              type: 'tool-result',
              output: 'Résultat du listing Halal Food Service',
              pegolottiSupplierResult: {
                kind: 'invoices',
                supplierId: 'halal-food-service',
                total: 1,
                invoices: [
                  {
                    id: 'invoice-2',
                    number: 'HFS-42',
                    issuedOn: '2026-11-13',
                    totalCents: 4499,
                    currency: 'EUR'
                  }
                ]
              }
            }
          ]
        }),
        row('a2', 'assistant', 'NO_REPLY')
      ],
      true
    )

    expect(slots.flatMap((slot) => slot.pegolottiSupplierCards ?? [])).toMatchObject([
      { kind: 'invoices', invoices: [{ id: 'invoice-1', number: '2026-042' }] },
      {
        kind: 'invoices',
        supplierId: 'halal-food-service',
        invoices: [{ id: 'invoice-2', number: 'HFS-42' }]
      }
    ])
  })
})
