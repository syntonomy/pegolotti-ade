import { mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { SecretStore } from '../../shared/secure-storage/secret-store'
import { WhatsAppAssistantChannel } from './whatsapp-assistant-channel'
import { whatsAppAgentPlatform } from './whatsapp-agent-platform'

it('only admits the WhatsApp creator and does not resend a replayed update after restart', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-22T12:00:00Z'))
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-whatsapp-'))
  const path = join(root, 'channel.json')
  const secrets: SecretStore = {
    encryptString: () => Buffer.from('sealed-fixture'),
    decryptString: () => 'fixture-key',
    isEncryptionAvailable: () => true,
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' })
  }
  const answer = vi.fn<ConstructorParameters<typeof WhatsAppAssistantChannel>[2]>(
    async ({ sessionId, text, rememberSession }) => {
      if (!sessionId) {
        await rememberSession('private-session')
      }
      return `Réponse à ${text}`
    }
  )
  const inbound = (id: string, from: string, body: string) => ({
    id,
    from,
    timestamp: '1795348801',
    type: 'text',
    text: { body }
  })
  const creator = inbound('wamid.first', 'user:creator', 'Bonjour')
  const foreign = inbound('wamid.other', 'user:other', 'Bonjour étranger')
  const next = inbound('wamid.second', 'user:creator', 'Mes produits')
  const batch = (messages: ReturnType<typeof inbound>[]) =>
    Response.json({
      object: 'whatsapp_agent_platform',
      entry: [
        { changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', messages } }] }
      ],
      next_offset: 1287
    })
  const outgoing: unknown[] = []
  const firstSent = Promise.withResolvers<void>()
  const secondSent = Promise.withResolvers<void>()
  const initial = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockImplementationOnce(async () => batch([foreign, creator]))
  const restored = vi.fn().mockImplementationOnce(async () => batch([creator, next, foreign]))
  function platform(updates: typeof initial) {
    return whatsAppAgentPlatform(async (rawUrl, input) => {
      const url = new URL(String(rawUrl))
      expect(url.origin).toBe('https://api.whatsapp.com')
      const body = input?.body ? JSON.parse(String(input.body)) : null
      switch (url.pathname) {
        case '/agent/v1/updates':
          return (
            (await updates(url.searchParams.get('offset'))) ?? new Response(null, { status: 204 })
          )
        case '/agent/v1/statuses':
          return body.message_id === foreign.id
            ? Response.json({ error: { code: 131005 } }, { status: 403 })
            : Response.json({ success: true })
        case '/agent/v1/messages':
          outgoing.push(body)
          if (body.context.message_id === creator.id) {
            firstSent.resolve()
          }
          if (body.context.message_id === next.id) {
            secondSent.resolve()
          }
          return Response.json({ messages: [{ id: 'wamid.reply' }] })
        default:
          throw new Error('Route inattendue')
      }
    })
  }
  const first = new WhatsAppAssistantChannel(path, secrets, answer, platform(initial))
  const second = new WhatsAppAssistantChannel(path, secrets, answer, platform(restored))
  try {
    const connection = first.connect('fixture-key', () => true)
    await vi.advanceTimersByTimeAsync(1)
    await expect(connection).resolves.toBe('listening')
    await vi.advanceTimersByTimeAsync(5_000)
    await firstSent.promise
    expect(readFileSync(path, 'utf8')).not.toContain('fixture-key')
    first.stop()
    await second.start()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(initial.mock.calls[0]).toEqual([null])
    expect(initial.mock.calls[1]).toEqual(['0'])
    await secondSent.promise
    expect(answer.mock.calls[1]?.[0]).toMatchObject({
      sessionId: 'private-session',
      text: 'Mes produits'
    })
    expect(outgoing).toEqual([
      {
        messaging_product: 'whatsapp',
        to: 'user:creator',
        type: 'text',
        text: { body: 'Réponse à Bonjour' },
        context: { message_id: 'wamid.first' }
      },
      {
        messaging_product: 'whatsapp',
        to: 'user:creator',
        type: 'text',
        text: { body: 'Réponse à Mes produits' },
        context: { message_id: 'wamid.second' }
      }
    ])
    expect(await second.disconnect()).toBe('disconnected')
  } finally {
    first.stop()
    second.stop()
    rmSync(path, { force: true })
    rmdirSync(root)
    vi.useRealTimers()
  }
})
