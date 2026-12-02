import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import type { PegolottiWhatsAppStatus } from '../../shared/pegolotti-whatsapp'
import type { SecretStore } from '../../shared/secure-storage/secret-store'
import { writeFileAtomically } from '../filesystem/atomic-file-publication'
import { WhatsAppAgentHttpError, whatsAppAgentPlatform } from './whatsapp-agent-platform'

const stateSchema = z.object({
  sealedKey: z.string().min(1),
  offset: z.string().regex(/^\d{1,19}$/),
  connectedAfter: z.number().int().nonnegative(),
  owner: z.string().nullable(),
  sessionId: z.string().nullable(),
  handled: z.array(z.string()).max(100)
})
type ChannelState = z.infer<typeof stateSchema>
export type WhatsAppAssistantAnswer = (input: {
  sessionId: string | null
  text: string
  signal: AbortSignal
  rememberSession: (id: string) => void
  conversationName?: string
}) => Promise<string | null>

const pollSpacingMs = 5_000
const replyDeadlineMs = 5 * 60_000
const validKey = z
  .string()
  .min(8)
  .max(4096)
  .regex(/^[\x21-\x7E]+$/)

export class WhatsAppAssistantChannel {
  private controller: AbortController | null = null
  private status: PegolottiWhatsAppStatus = 'disconnected'

  constructor(
    private readonly path: string,
    private readonly secrets: SecretStore,
    private readonly answer: WhatsAppAssistantAnswer,
    private readonly platform = whatsAppAgentPlatform()
  ) {}

  readStatus(): PegolottiWhatsAppStatus {
    return this.status
  }

  start(): void {
    if (this.controller) {
      return
    }
    try {
      const state = stateSchema.parse(JSON.parse(readFileSync(this.path, 'utf8')))
      this.assertKeychain()
      this.listen(state, this.secrets.decryptString(Buffer.from(state.sealedKey, 'base64')))
    } catch (error) {
      this.status =
        (error as NodeJS.ErrnoException).code === 'ENOENT'
          ? 'disconnected'
          : 'temporarily_unavailable'
    }
  }

  async connect(value: unknown, isCurrent: () => boolean): Promise<PegolottiWhatsAppStatus> {
    const parsed = validKey.safeParse(value)
    if (!parsed.success) {
      throw new Error('Saisissez la clé fournie dans votre discussion WhatsApp Agents.')
    }
    this.assertKeychain()
    this.stop()
    const controller = new AbortController()
    this.controller = controller
    const { signal } = controller
    try {
      const connectedAfter = Math.ceil(Date.now() / 1000)
      const probe = await this.platform.poll(parsed.data, null, signal, true)
      await delay(Math.max(0, connectedAfter * 1000 - Date.now()), undefined, { signal })
      signal.throwIfAborted()
      if (!isCurrent()) {
        throw new Error('Le profil Pegolotti a changé.')
      }
      const state: ChannelState = {
        sealedKey: this.secrets.encryptString(parsed.data).toString('base64'),
        offset: probe.offset ?? '0',
        // A first poll without an offset may return 204 without a cursor. Filter old retained traffic.
        connectedAfter,
        owner: null,
        sessionId: null,
        handled: []
      }
      mkdirSync(dirname(this.path), { recursive: true })
      this.save(state)
      this.listen(state, parsed.data)
      return this.status
    } catch (error) {
      if (this.controller === controller) {
        this.stop()
        this.start()
      }
      if (keyRejected(error)) {
        throw new Error(
          'WhatsApp a refusé cette clé. Vérifiez-la dans la discussion de votre agent.'
        )
      }
      throw new Error('La connexion à WhatsApp n’a pas pu être vérifiée.')
    }
  }

  disconnect(): PegolottiWhatsAppStatus {
    rmSync(this.path, { force: true })
    this.stop()
    this.status = 'disconnected'
    return this.status
  }

  stop(): void {
    this.controller?.abort()
    this.controller = null
  }

  private assertKeychain(): void {
    if (this.secrets.describeSealing?.().kind !== 'os-keychain') {
      throw new Error('Le coffre de votre système doit être déverrouillé pour connecter WhatsApp.')
    }
  }

  private listen(state: ChannelState, key: string): void {
    const controller = new AbortController()
    this.controller = controller
    this.status = 'listening'
    void this.poll(state, key, controller.signal)
  }

  private save(state: ChannelState): void {
    writeFileAtomically(this.path, JSON.stringify(state), { mode: 0o600 })
  }

  private async poll(state: ChannelState, key: string, signal: AbortSignal): Promise<void> {
    let waitMs = pollSpacingMs
    while (!signal.aborted) {
      try {
        const updates = await this.platform.poll(key, state.offset, signal)
        signal.throwIfAborted()
        if (this.status === 'temporarily_unavailable') {
          this.status = 'listening'
        }
        for (const message of updates.messages) {
          signal.throwIfAborted()
          if (
            Number(message.timestamp) < state.connectedAfter ||
            (state.owner !== null && message.from !== state.owner) ||
            state.handled.includes(message.id)
          ) {
            continue
          }
          if (state.owner === null) {
            const creator = await this.platform.verifyCreator(key, message, signal)
            signal.throwIfAborted()
            if (!creator) {
              await delay(pollSpacingMs, undefined, { signal })
              continue
            }
          }
          const received = {
            ...state,
            owner: message.from,
            handled: [...state.handled.slice(-99), message.id]
          }
          // Commit before the turn and send. An interrupted delivery must never post a second reply.
          this.save(received)
          state = received
          this.status = 'working'
          try {
            const reply = await this.answer({
              sessionId: state.sessionId,
              text: message.text.body,
              signal: AbortSignal.any([signal, AbortSignal.timeout(replyDeadlineMs)]),
              rememberSession: (id) => {
                signal.throwIfAborted()
                const linked = { ...state, sessionId: id }
                this.save(linked)
                state = linked
              }
            })
            signal.throwIfAborted()
            if (reply?.trim()) {
              await this.platform.reply(key, message, reply, signal)
              signal.throwIfAborted()
              this.status = 'listening'
              await delay(pollSpacingMs, undefined, { signal })
            } else {
              this.status = 'message_failed'
            }
          } catch (error) {
            if (signal.aborted || keyRejected(error)) {
              throw error
            }
            this.status = 'message_failed'
          }
        }
        if (updates.offset !== null && updates.offset !== state.offset) {
          const advanced = { ...state, offset: updates.offset }
          this.save(advanced)
          state = advanced
        }
        waitMs = pollSpacingMs
      } catch (error) {
        if (signal.aborted) {
          return
        }
        if (keyRejected(error)) {
          this.status = 'key_rejected'
          return
        }
        this.status = 'temporarily_unavailable'
        waitMs = Math.min(waitMs * 2, 60_000)
      }
      await delay(waitMs, undefined, { signal }).catch(() => undefined)
    }
  }
}

function keyRejected(error: unknown): boolean {
  return error instanceof WhatsAppAgentHttpError && (error.status === 401 || error.status === 403)
}
