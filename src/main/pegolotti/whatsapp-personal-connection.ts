import pino from 'pino'
import type * as BaileysModule from '@whiskeysockets/baileys'
import type { openWhatsAppPersonalAuth } from './whatsapp-personal-auth'
type Baileys = typeof BaileysModule
type Socket = ReturnType<Baileys['makeWASocket']>

export type Connection = {
  abort: AbortController
  auth: Awaited<ReturnType<typeof openWhatsAppPersonalAuth>>
  socket?: Socket
  since: number
  seen: Set<string>
  queue: Promise<void>
  sessionId: string | null
  linked: boolean
  version?: Awaited<ReturnType<Baileys['fetchLatestBaileysVersion']>>['version']
}

const logger = pino({ level: 'silent' })

export function makePersonalWhatsAppSocket(baileys: Baileys, connection: Connection): Socket {
  return baileys.makeWASocket({
    ...(connection.version ? { version: connection.version } : {}),
    auth: connection.auth.state,
    logger,
    browser: ['Pegolotti', 'Chrome', '120.0'],
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => false,
    markOnlineOnConnect: false,
    getMessage: async () => ({ conversation: '' })
  })
}
