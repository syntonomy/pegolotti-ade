import { expect, it } from 'vitest'
import type { Bot } from './bot-types'
import type { BotChatTreeChat } from './bots/bot-chat-tree'
import { listPegolottiConversations } from './pegolotti-conversations'

const bot = (id: string, fields: Partial<Bot>): Bot =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the fields the list reads.
  ({ id, name: id, chatSessionId: null, updatedAt: 1, ...fields }) as Bot

const chat = (fields: Partial<BotChatTreeChat>): BotChatTreeChat =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the fields the list reads.
  ({ chatId: 'chat', live: 'idle', lastActiveAt: 1, unread: false, ...fields }) as BotChatTreeChat

it('lists Pegolotti first, then who waits on the owner, and hides delegated specialists', () => {
  const rows = listPegolottiConversations(
    [
      bot('factures', { pegolottiManagedRole: 'invoices' }),
      bot('metro', {
        pegolottiManagedRole: 'supplier-agent',
        pegolottiConnectorReadAccess: { metro: true }
      }),
      bot('bullays', {
        pegolottiManagedRole: 'supplier-agent',
        pegolottiConnectorReadAccess: { bullays: true }
      }),
      bot('orphan', { pegolottiManagedRole: 'supplier-agent' }),
      bot('pegolotti', { pegolottiManagedRole: 'main-assistant' })
    ],
    new Map([
      ['metro', chat({ lastActiveAt: 900, preview: 'Facture reçue', unread: true })],
      ['bullays', chat({ lastActiveAt: 5, live: 'needs-you' })]
    ])
  )
  expect(rows.map(({ botId, kind, pinned }) => [botId, kind, pinned])).toEqual([
    ['pegolotti', 'pegolotti', true],
    ['bullays', 'supplier', false],
    ['metro', 'supplier', false]
  ])
  expect(rows[2]).toMatchObject({ supplierId: 'metro', preview: 'Facture reçue', unread: true })
})
