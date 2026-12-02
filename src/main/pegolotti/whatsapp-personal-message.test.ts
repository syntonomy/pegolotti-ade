import type { WAMessage } from '@whiskeysockets/baileys'
import { expect, it } from 'vitest'
import { personalWhatsAppMessage } from './whatsapp-personal-message'

const phoneChat = '15550001111@s.whatsapp.net'
const lidChat = '918765432100@lid'
const owner = { id: '15550001111:2@s.whatsapp.net', lid: '918765432100:2@lid' }
const listeningSince = 1_795_348_800
const selfMessage = {
  key: { id: 'PERSONAL_1', fromMe: true, remoteJid: phoneChat },
  messageTimestamp: 1_795_348_801,
  message: { conversation: 'Quels produits dois-je commander ?' }
} satisfies WAMessage

function receive(message: WAMessage): ReturnType<typeof personalWhatsAppMessage> {
  return personalWhatsAppMessage(owner, message, (jid) => jid.replace(/:\d+@/, '@'), listeningSince)
}

it('accepts messages in the account’s own phone-number and linked-identity chats', () => {
  expect(receive(selfMessage)).toEqual({
    id: 'PERSONAL_1',
    chat: '15550001111@s.whatsapp.net',
    text: 'Quels produits dois-je commander ?'
  })
  expect(
    receive({
      ...selfMessage,
      key: { id: 'PERSONAL_2', fromMe: true, remoteJid: lidChat },
      message: { extendedTextMessage: { text: 'Quelles sont les promotions ?' } }
    })
  ).toEqual({
    id: 'PERSONAL_2',
    chat: '918765432100@lid',
    text: 'Quelles sont les promotions ?'
  })
})

it.each<{ subject: string; message: WAMessage }>([
  {
    subject: 'a message sent to a group',
    message: { ...selfMessage, key: { ...selfMessage.key, remoteJid: '15550001111@g.us' } }
  },
  {
    subject: 'a message sent to another contact',
    message: {
      ...selfMessage,
      key: { ...selfMessage.key, remoteJid: '15550002222@s.whatsapp.net' }
    }
  },
  {
    subject: 'a message sent by another account',
    message: { ...selfMessage, key: { ...selfMessage.key, fromMe: false } }
  },
  {
    subject: 'a message sent before the current session',
    message: { ...selfMessage, messageTimestamp: 1_795_348_799 }
  },
  {
    subject: 'an echo of an assistant reply',
    message: {
      ...selfMessage,
      message: { conversation: 'Pegolotti\n\nVoici la liste des produits.' }
    }
  },
  {
    subject: 'a bot participant in an apparent self-chat',
    message: { ...selfMessage, key: { ...selfMessage.key, participantAlt: '15550009999@bot' } }
  },
  {
    subject: 'a Meta AI message in an apparent self-chat',
    message: { ...selfMessage, isSupportAiMessage: true }
  }
])('rejects $subject', ({ message }) => {
  expect(receive(message)).toBeNull()
})
