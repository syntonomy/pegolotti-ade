import { describe, expect, it } from 'vitest'
import { structuredAgentSessionStatusBlock } from './agent-session/view/structured-agent-session-status-block'
import { pegolottiConversationEventBody } from './pegolotti-conversation-event-note'

describe('Pegolotti conversation event note', () => {
  it('reaches the chat line as a Pegolotti event', () => {
    const body = pegolottiConversationEventBody({
      id: 'invoice-inbox:metro:F-1.pdf',
      at: 1_800_000_000_000,
      text: 'Facture reçue dans le dossier des factures : F-1.pdf'
    })

    expect(structuredAgentSessionStatusBlock(body)).toEqual({
      type: 'text',
      text: 'Facture reçue dans le dossier des factures : F-1.pdf',
      presentation: 'pegolotti-event',
      pegolottiEvent: {
        id: 'invoice-inbox:metro:F-1.pdf',
        at: 1_800_000_000_000,
        text: 'Facture reçue dans le dossier des factures : F-1.pdf'
      }
    })
  })
})
