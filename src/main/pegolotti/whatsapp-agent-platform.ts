import { z } from 'zod'

const origin = 'https://api.whatsapp.com/agent/v1/'
const recipient = z.string().regex(/^user:[A-Za-z0-9._:-]{1,200}$/)
const message = z.object({
  id: z.string().min(1).max(512),
  from: recipient,
  timestamp: z.string().regex(/^\d{1,12}$/),
  type: z.literal('text'),
  text: z.object({ body: z.string().min(1).max(8192) })
})
const updates = z.object({
  object: z.literal('whatsapp_agent_platform'),
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          field: z.literal('messages'),
          value: z.object({
            messaging_product: z.literal('whatsapp'),
            messages: z.array(z.unknown()).optional()
          })
        })
      )
    })
  ),
  next_offset: z.string().regex(/^\d{1,19}$/)
})

export type WhatsAppTextMessage = z.infer<typeof message>

type WhatsAppAgentRequest =
  | { messaging_product: 'whatsapp'; status: 'read'; message_id: string }
  | {
      messaging_product: 'whatsapp'
      to: string
      type: 'text'
      text: { body: string }
      context: { message_id: string }
    }

export class WhatsAppAgentHttpError extends Error {
  constructor(readonly status: number) {
    super(`Le service WhatsApp a retourné le statut ${status}.`)
  }
}

export function whatsAppAgentPlatform(request: typeof fetch = globalThis.fetch) {
  function call(
    key: string,
    url: URL,
    signal: AbortSignal,
    body?: WhatsAppAgentRequest
  ): Promise<Response> {
    return request(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${key}`,
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {})
    })
  }

  return {
    async poll(key: string, offset: string | null, signal: AbortSignal, probe = false) {
      const url = new URL('updates', origin)
      url.searchParams.set('limit', '50')
      url.searchParams.set('timeout', probe ? '0' : '15')
      if (offset !== null) {
        url.searchParams.set('offset', offset)
      }
      const response = await call(key, url, signal)
      if (response.status === 204) {
        return { offset, messages: [] }
      }
      if (!response.ok) {
        throw new WhatsAppAgentHttpError(response.status)
      }
      const body = updates.parse(
        JSON.parse(await response.text(), (name, value: unknown, context?: { source?: string }) => {
          if (name !== 'next_offset' || typeof value !== 'number') {
            return value
          }
          return context?.source ?? (Number.isSafeInteger(value) ? String(value) : null)
        })
      )
      const messages = body.entry.flatMap(({ changes }) =>
        changes.flatMap(({ value }) =>
          (value.messages ?? []).flatMap((candidate) => {
            const parsed = message.safeParse(candidate)
            return parsed.success ? [parsed.data] : []
          })
        )
      )
      return { offset: body.next_offset, messages }
    },
    async verifyCreator(
      key: string,
      inbound: WhatsAppTextMessage,
      signal: AbortSignal
    ): Promise<boolean> {
      const response = await call(key, new URL('statuses', origin), signal, {
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: inbound.id
      })
      if (response.status === 403) {
        const body: unknown = await response.json().catch(() => null)
        if (z.object({ error: z.object({ code: z.literal(131005) }) }).safeParse(body).success) {
          return false
        }
      }
      if (!response.ok) {
        throw new WhatsAppAgentHttpError(response.status)
      }
      z.object({ success: z.literal(true) }).parse(await response.json())
      return true
    },
    async reply(
      key: string,
      inbound: WhatsAppTextMessage,
      text: string,
      signal: AbortSignal
    ): Promise<void> {
      const body = Array.from(text.trim()).slice(0, 4096).join('')
      if (!body) {
        return
      }
      const response = await call(key, new URL('messages', origin), signal, {
        messaging_product: 'whatsapp',
        to: recipient.parse(inbound.from),
        type: 'text',
        text: { body },
        context: { message_id: inbound.id }
      })
      if (!response.ok) {
        throw new WhatsAppAgentHttpError(response.status)
      }
      z.object({ messages: z.array(z.object({ id: z.string().min(1) })).min(1) }).parse(
        await response.json()
      )
    }
  }
}
