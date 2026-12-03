import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, rmSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type * as Baileys from '@whiskeysockets/baileys'
import type { AuthenticationState, WAMessage } from '@whiskeysockets/baileys'
import { makeWASocket } from '@whiskeysockets/baileys'
import { expect, it, vi } from 'vitest'
import type { SecretStore } from '../../shared/secure-storage/secret-store'
import type { WhatsAppAssistantAnswer } from './whatsapp-assistant-channel'
import { WhatsAppPersonalChannel } from './whatsapp-personal-channel'

vi.mock('@whiskeysockets/baileys', async (original) => ({
  ...(await original<typeof Baileys>()),
  fetchLatestBaileysVersion: async () => ({ version: [2, 3000, 1], isLatest: true }),
  makeWASocket: vi.fn()
}))

const phone = '15550000111@s.whatsapp.net'
const lid = '91234567890@lid'
const owner = { id: '15550000111:7@s.whatsapp.net', lid: '91234567890:7@lid' }

function message(id: string, remoteJid: string, text: string, fromMe = true): WAMessage {
  return {
    key: { id, remoteJid, fromMe },
    messageTimestamp: 1_795_348_800,
    message: { conversation: text }
  }
}

function fixtureSocket(auth: AuthenticationState) {
  const ev = new EventEmitter()
  const deliveries = new Map<string, ReturnType<typeof Promise.withResolvers<string>>>()
  const receipt = (chat: string) => {
    let pending = deliveries.get(chat)
    if (!pending) {
      pending = Promise.withResolvers<string>()
      deliveries.set(chat, pending)
    }
    return pending
  }
  return {
    delivery: (chat: string) => receipt(chat).promise,
    auth,
    ev,
    ws: new EventEmitter(),
    user: owner,
    logout: vi.fn(async () => undefined),
    end: vi.fn(),
    sendMessage: vi.fn(
      async (chat: string, payload: { text: string }, options: { messageId: string }) => {
        receipt(chat).resolve(payload.text)
        ev.emit('messages.upsert', {
          messages: [message(options.messageId, chat, payload.text.replace(/^Pegolotti\n\n/u, ''))],
          type: 'append'
        })
      }
    )
  }
}

it('pairs a linked device and forwards only the owner’s self-chat to the same assistant conversation', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-22T12:00:00Z'))
  const directory = mkdtempSync(join(tmpdir(), 'pegolotti-whatsapp-personal-'))
  let saved = ''
  const secrets: SecretStore = {
    encryptString(value) {
      saved = value
      return Buffer.from('sealed-fixture')
    },
    decryptString: () => saved,
    isEncryptionAvailable: () => true,
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' })
  }
  const firstSocket = Promise.withResolvers<ReturnType<typeof fixtureSocket>>()
  const restoredSocket = Promise.withResolvers<ReturnType<typeof fixtureSocket>>()
  const pendingSockets = [firstSocket, restoredSocket]
  vi.mocked(makeWASocket).mockImplementation(({ auth }) => {
    const socket = fixtureSocket(auth)
    pendingSockets.shift()?.resolve(socket)
    return socket as unknown as ReturnType<typeof makeWASocket>
  })
  const firstReply = Promise.withResolvers<string>()
  const firstMessageAccepted = Promise.withResolvers<Parameters<WhatsAppAssistantAnswer>[0]>()
  const answer = vi.fn<WhatsAppAssistantAnswer>().mockImplementation(async (input) => {
    if (!input.sessionId) {
      firstMessageAccepted.resolve(input)
      await input.rememberSession('self-chat-session')
      return firstReply.promise
    }
    return `Réponse à ${input.text}`
  })
  const first = new WhatsAppPersonalChannel(directory, secrets, answer)
  const restored = new WhatsAppPersonalChannel(directory, secrets, answer)
  try {
    await first.pair(() => undefined)
    const socket = await firstSocket.promise
    socket.auth.creds.me = owner
    socket.auth.creds.registered = true
    socket.ev.emit('creds.update', { me: owner, registered: true })
    socket.ev.emit('connection.update', { connection: 'open' })

    const firstMessage = message('inbound-1', lid, 'Bonjour')
    socket.ws.emit('CB:message', {
      attrs: { id: 'meta-ai', recipient: '123@bot' }
    })
    socket.ev.emit('messages.upsert', {
      type: 'append',
      messages: [
        message('foreign-chat', '15550000222@s.whatsapp.net', 'Conversation privée'),
        message('foreign-author', lid, 'Message tiers', false),
        message('meta-ai', lid, 'Question à Meta AI'),
        firstMessage,
        firstMessage
      ]
    })
    socket.ev.emit('messages.upsert', {
      type: 'notify',
      messages: [message('inbound-2', phone, 'Mes produits')]
    })
    await firstMessageAccepted.promise
    expect(answer.mock.calls[0]?.[0]).toMatchObject({ text: 'Bonjour', sessionId: null })
    expect(first.readStatus()).toMatchObject({ state: 'working' })
    const sent = Promise.all([socket.delivery(lid), socket.delivery(phone)])
    firstReply.resolve('Salut')
    await expect(sent).resolves.toEqual([
      'Pegolotti\n\nSalut',
      'Pegolotti\n\nRéponse à Mes produits'
    ])
    expect(answer.mock.calls.map(([input]) => [input.text, input.sessionId])).toEqual([
      ['Bonjour', null],
      ['Mes produits', 'self-chat-session']
    ])

    await socket.auth.keys.get('session', [])
    first.stop()
    await restored.start()
    const resumed = await restoredSocket.promise
    expect(resumed.auth.creds.me).toEqual(owner)
    resumed.ev.emit('connection.update', { connection: 'open' })
    resumed.ev.emit('messages.upsert', {
      type: 'append',
      messages: [message('inbound-3', lid, 'Après redémarrage')]
    })
    await expect(resumed.delivery(lid)).resolves.toBe('Pegolotti\n\nRéponse à Après redémarrage')
    expect(answer.mock.calls[2]?.[0]).toMatchObject({
      text: 'Après redémarrage',
      sessionId: 'self-chat-session'
    })
    await expect(restored.disconnect()).resolves.toEqual({ state: 'disconnected' })
    expect(existsSync(join(directory, 'whatsapp-personal-auth'))).toBe(false)
    expect(existsSync(join(directory, 'whatsapp-personal-conversation'))).toBe(false)
  } finally {
    firstReply.resolve('')
    first.stop()
    restored.stop()
    rmSync(join(directory, 'whatsapp-personal-auth'), { force: true })
    rmSync(join(directory, 'whatsapp-personal-conversation'), { force: true })
    rmdirSync(directory)
    vi.useRealTimers()
  }
})
