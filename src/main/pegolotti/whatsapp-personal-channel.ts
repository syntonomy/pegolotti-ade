import { makePersonalWhatsAppSocket, type Connection } from './whatsapp-personal-connection'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type * as BaileysModule from '@whiskeysockets/baileys'
import type { PegolottiWhatsAppPersonalStatus } from '../../shared/pegolotti-whatsapp'
import type { SecretStore } from '../../shared/secure-storage/secret-store'
import { writeFileAtomicallyAsync } from '../filesystem/atomic-file-publication'
import { encodeMobilePairingQr } from '../runtime/rpc/server/pairing/mobile-pairing-qr'
import { openWhatsAppPersonalAuth } from './whatsapp-personal-auth'
import type { WhatsAppAssistantAnswer } from './whatsapp-assistant-channel'
import {
  personalWhatsAppMessage,
  rememberWhatsAppMessage,
  whatsappReplyPrefix
} from './whatsapp-personal-message'

type Baileys = typeof BaileysModule

export class WhatsAppPersonalChannel {
  private revision = 0
  private conversationWrites = Promise.resolve()
  private status: PegolottiWhatsAppPersonalStatus = { state: 'disconnected' }
  private startToken: AbortController | undefined
  private connection: Connection | undefined
  private disconnecting: Promise<PegolottiWhatsAppPersonalStatus> | undefined

  constructor(
    private readonly directory: string,
    private readonly secrets: SecretStore,
    private readonly answer: WhatsAppAssistantAnswer
  ) {}

  readStatus(): PegolottiWhatsAppPersonalStatus {
    return this.status
  }

  async start(): Promise<void> {
    const revision = this.revision
    if (this.disconnecting) {
      await this.disconnecting
    }
    if (revision !== this.revision) {
      return
    }
    await this.open(false)
  }

  async pair(assertCurrent: () => void): Promise<PegolottiWhatsAppPersonalStatus> {
    await this.disconnecting
    assertCurrent()
    return this.open(true)
  }

  stop(): void {
    this.revision++
    this.detach()?.socket?.end(undefined)
  }

  async disconnect(): Promise<PegolottiWhatsAppPersonalStatus> {
    if (!this.disconnecting) {
      this.disconnecting = this.unlink().finally(() => {
        this.disconnecting = undefined
      })
    }
    return this.disconnecting
  }

  private get authPath(): string {
    return join(this.directory, 'whatsapp-personal-auth')
  }

  private get conversationPath(): string {
    return join(this.directory, 'whatsapp-personal-conversation')
  }

  private detach(): Connection | undefined {
    this.startToken?.abort()
    this.startToken = undefined
    const connection = this.connection
    this.connection = undefined
    connection?.auth.close()
    return connection
  }

  private async unlink(): Promise<PegolottiWhatsAppPersonalStatus> {
    const connection = this.detach()
    try {
      await this.clearStoredSession(connection?.auth)
      if (connection?.socket && connection.auth.state.creds.me?.id) {
        await Promise.race([
          connection.socket.logout(),
          delay(5000, undefined, { ref: false })
        ]).catch(() => undefined)
      }
      return (this.status = { state: 'disconnected' })
    } catch {
      return (this.status = { state: 'error' })
    } finally {
      connection?.socket?.end(undefined)
    }
  }

  private async clearStoredSession(auth?: Connection['auth']): Promise<void> {
    await (auth ? auth.clear() : rm(this.authPath, { force: true }))
    await this.conversationWrites
    await rm(this.conversationPath, { force: true })
  }

  private async open(interactive: boolean): Promise<PegolottiWhatsAppPersonalStatus> {
    if (this.startToken) {
      return this.status
    }
    if (this.secrets.describeSealing?.().kind !== 'os-keychain') {
      return (this.status = { state: 'unavailable' })
    }
    const abort = new AbortController()
    this.startToken = abort
    this.status = { state: 'connecting' }
    try {
      const baileys = await import('@whiskeysockets/baileys')
      abort.signal.throwIfAborted()
      const auth = await openWhatsAppPersonalAuth(this.authPath, this.secrets, baileys)
      if (abort.signal.aborted) {
        auth.close()
        return this.status
      }
      if (!interactive && !auth.state.creds.me?.id) {
        auth.close()
        this.stop()
        return (this.status = { state: 'disconnected' })
      }
      let sessionId: string | null = null
      if (auth.state.creds.me?.id) {
        sessionId = await readFile(this.conversationPath, 'utf8').then(
          (text) => text.trim() || null,
          (error: unknown) => {
            if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
              return null
            }
            throw error
          }
        )
      }
      abort.signal.throwIfAborted()
      const connection: Connection = {
        abort,
        auth,
        since: Math.floor(Date.now() / 1000),
        seen: new Set(),
        queue: Promise.resolve(),
        sessionId,
        linked: Boolean(auth.state.creds.me?.id)
      }
      this.connection = connection
      void this.connect(connection, baileys)
    } catch {
      this.fail(abort)
    }
    return this.status
  }

  private fail(abort: AbortController, state: 'error' | 'passkey_required' = 'error'): void {
    if (this.startToken === abort) {
      this.stop()
      this.status = { state }
    }
  }

  // The socket, QR and retry settings follow Hermes scripts/whatsapp-bridge/bridge.js.
  private async connect(connection: Connection, baileys: Baileys): Promise<void> {
    const { abort, auth } = connection
    try {
      if (!connection.version) {
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(4000)])
        const release = await baileys.fetchLatestBaileysVersion({ signal }).catch(() => null)
        connection.version = release?.version
      }
      if (abort.signal.aborted) {
        return
      }
      const socket = makePersonalWhatsAppSocket(baileys, connection)
      connection.socket = socket
      const active = () => !abort.signal.aborted && connection.socket === socket
      socket.ev.on('creds.update', () => {
        if (active()) {
          void auth.saveCreds().catch(() => this.fail(abort))
        }
      })
      socket.ws.on('CB:notification', (node) => {
        if (active() && node.attrs.type === 'passkey_prologue_request' && !connection.linked) {
          this.fail(abort, 'passkey_required')
        }
      })
      socket.ws.prependListener('CB:message', (node) => {
        const { id, recipient } = node.attrs
        if (active() && id && recipient?.endsWith('@bot')) {
          rememberWhatsAppMessage(connection.seen, id)
        }
      })
      socket.ev.on('connection.update', (update) => {
        const handle = async () => {
          if (!active()) {
            return
          }
          if (update.connection === 'open') {
            connection.linked = true
            this.status = { state: 'connected' }
          } else if (update.connection === 'close') {
            connection.socket = undefined
            const reason = (
              update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
            )?.output?.statusCode
            if (reason === baileys.DisconnectReason.loggedOut) {
              await this.disconnect()
            } else if (reason === baileys.DisconnectReason.connectionReplaced) {
              this.fail(abort)
            } else {
              this.status = { state: 'connecting' }
              const wait = reason === baileys.DisconnectReason.restartRequired ? 1000 : 3000
              void delay(wait, undefined, { signal: abort.signal, ref: false }).then(
                () => this.connect(connection, baileys),
                () => undefined
              )
            }
          } else if (update.qr) {
            const qr = update.qr
            this.status = { state: 'pairing' }
            void encodeMobilePairingQr(qr).then((image) => {
              if (active() && this.status.state === 'pairing') {
                if (image.ok) {
                  this.status = { state: 'pairing', qrDataUrl: image.qrDataUrl }
                } else {
                  this.fail(abort)
                }
              }
            })
          }
        }
        void handle().catch(() => this.fail(abort))
      })
      socket.ev.on('messages.upsert', ({ messages, type }) => {
        if (!active() || (type !== 'notify' && type !== 'append')) {
          return
        }
        for (const message of messages) {
          const inbound = personalWhatsAppMessage(
            socket.user,
            message,
            baileys.jidNormalizedUser,
            connection.since
          )
          if (inbound && !connection.seen.has(inbound.id)) {
            rememberWhatsAppMessage(connection.seen, inbound.id)
            connection.queue = connection.queue.then(() =>
              this.reply(connection, inbound, baileys.generateMessageIDV2)
            )
          }
        }
      })
    } catch {
      this.fail(abort)
    }
  }

  private async reply(
    connection: Connection,
    inbound: { chat: string; text: string },
    generateId: Baileys['generateMessageIDV2']
  ): Promise<void> {
    const { abort } = connection
    if (abort.signal.aborted || !connection.socket) {
      return
    }
    this.status = { state: 'working' }
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(5 * 60_000)])
    try {
      const text = await this.answer({
        text: inbound.text,
        conversationName: 'WhatsApp personnel',
        sessionId: connection.sessionId,
        signal,
        rememberSession: async (id) => {
          signal.throwIfAborted()
          const saving = this.conversationWrites.then(() =>
            writeFileAtomicallyAsync(this.conversationPath, id, {
              mode: 0o600,
              assertCurrent: () => signal.throwIfAborted()
            })
          )
          this.conversationWrites = saving.catch(() => undefined)
          await saving
          signal.throwIfAborted()
          connection.sessionId = id
        }
      })
      signal.throwIfAborted()
      const socket = connection.socket
      if (socket && text?.trim()) {
        const messageId = generateId(socket.user?.id)
        rememberWhatsAppMessage(connection.seen, messageId)
        await Promise.race([
          socket.sendMessage(inbound.chat, { text: whatsappReplyPrefix + text }, { messageId }),
          delay(30_000, undefined, { signal, ref: false })
        ])
      }
    } catch {
      // The next user message can use the same conversation after a transient agent error.
    } finally {
      if (!abort.signal.aborted && this.status.state === 'working') {
        this.status = { state: 'connected' }
      }
    }
  }
}
