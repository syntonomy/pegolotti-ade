import { expect, it } from 'vitest'
import { structuredAgentSessionSendBody } from '../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { PegolottiChatDraftContexts } from './pegolotti-chat-draft-context'

it('associates the selected record with the draft in its own live conversation', () => {
  const drafts = new PegolottiChatDraftContexts()
  let current = true
  const question = 'Peux-tu m’expliquer la commande « ABC-42 » ?'
  const record = 'Identité exacte : order:record-1'
  const sent = structuredAgentSessionSendBody(`J’ai deux questions.\n\n${question}`, [])
  drafts.register({
    sessionId: 'commandes',
    text: question,
    context: record,
    isCurrent: () => current
  })
  expect(JSON.stringify(sent)).not.toContain('order:record-1')
  expect(drafts.forMessage('commandes', sent)).toContain(record)
  expect(drafts.forMessage('factures', sent)).toBeNull()
  expect(
    drafts.forMessage(
      'commandes',
      structuredAgentSessionSendBody(`${question} Je voulais une autre commande.`, [])
    )
  ).toBeNull()
  current = false
  expect(drafts.forMessage('commandes', sent)).toBeNull()
})
