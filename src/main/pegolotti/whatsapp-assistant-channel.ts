import { mkdir, readFile, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { delayUnlessAborted } from '../../shared/concurrency/abort-aware-delay'
import { z } from 'zod'
import type { PegolottiWhatsAppStatus } from '../../shared/pegolotti-whatsapp'
import type { SecretStore } from '../../shared/secure-storage/secret-store'
import { writeFileAtomicallyAsync } from '../filesystem/atomic-file-publication'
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
  rememberSession: (id: string) => Promise<void>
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
  private revision = 0
  private writes = Promise.resolve()
  private disconnecting?: Promise<PegolottiWhatsAppStatus>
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

  async start(): Promise<void> {
    const revision = this.revision
    if (this.disconnecting) {
      await this.disconnecting
    }
    if (revision !== this.revision) {
      return
    }
    if (this.controller) {
      return
    }
    const controller = new AbortController()
    this.controller = controller
    try {
      const state = stateSchema.parse(JSON.parse(await readFile(this.path, 'utf8')))
      controller.signal.throwIfAborted()
      this.assertKeychain()
      this.listen(
        state,
        this.secrets.decryptString(Buffer.from(state.sealedKey, 'base64')),
        controller
      )
    } catch (error) {
      if (this.controller !== controller) {
        return
      }
      this.controller = null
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
    if (this.disconnecting) {
      await this.disconnecting
    }
    if (!isCurrent()) {
      throw new Error('Le profil Pegolotti a changé.')
    }
    this.stop()
    const controller = new AbortController()
    this.controller = controller
    const { signal } = controller
    try {
      const connectedAfter = Math.ceil(Date.now() / 1000)
      const probe = await this.platform.poll(parsed.data, null, signal, true)
      await delayUnlessAborted(Math.max(0, connectedAfter * 1000 - Date.now()), signal)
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
      await mkdir(dirname(this.path), { recursive: true })
      await this.save(state, signal)
      signal.throwIfAborted()
      this.listen(state, parsed.data, controller)
      return this.status
    } catch (error) {
      if (this.controller === controller) {
        this.stop()
        await this.start()
      }
      if (keyRejected(error)) {
        throw new Error(
          'WhatsApp a refusé cette clé. Vérifiez-la dans la discussion de votre agent.'
        )
      }
      throw new Error('La connexion à WhatsApp n’a pas pu être vérifiée.')
    }
  }

  async disconnect(): Promise<PegolottiWhatsAppStatus> {
    if (!this.disconnecting) {
      this.stop()
      this.disconnecting = (async () => {
        await this.writes
        await rm(this.path, { force: true })
        this.status = 'disconnected'
        return this.status
      })().finally(() => {
        this.disconnecting = undefined
      })
    }
    return this.disconnecting
  }

  stop(): void {
    this.revision++
    this.controller?.abort()
    this.controller = null
  }

  private assertKeychain(): void {
    if (this.secrets.describeSealing?.().kind !== 'os-keychain') {
      throw new Error('Le coffre de votre système doit être déverrouillé pour connecter WhatsApp.')
    }
  }

  private listen(state: ChannelState, key: string, controller: AbortController): void {
    this.controller = controller
    this.status = 'listening'
    void this.poll(state, key, controller.signal)
  }

  private save(state: ChannelState, signal: AbortSignal): Promise<void> {
    const saving = this.writes.then(() =>
      writeFileAtomicallyAsync(this.path, JSON.stringify(state), {
        mode: 0o600,
        assertCurrent: () => signal.throwIfAborted()
      })
    )
    this.writes = saving.catch(() => undefined)
    return saving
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
              await delayUnlessAborted(pollSpacingMs, signal)
              continue
            }
          }
          const received = {
            ...state,
            owner: message.from,
            handled: [...state.handled.slice(-99), message.id]
          }
          // Commit before the turn and send. An interrupted delivery must never post a second reply.
          await this.save(received, signal)
          state = received
          this.status = 'working'
          try {
            const reply = await this.answer({
              sessionId: state.sessionId,
              text: message.text.body,
              signal: AbortSignal.any([signal, AbortSignal.timeout(replyDeadlineMs)]),
              rememberSession: async (id) => {
                signal.throwIfAborted()
                const linked = { ...state, sessionId: id }
                await this.save(linked, signal)
                state = linked
              }
            })
            signal.throwIfAborted()
            if (reply?.trim()) {
              await this.platform.reply(key, message, reply, signal)
              signal.throwIfAborted()
              this.status = 'listening'
              await delayUnlessAborted(pollSpacingMs, signal)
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
          await this.save(advanced, signal)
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
      await delayUnlessAborted(waitMs, signal)
    }
  }
}

function keyRejected(error: unknown): boolean {
  return error instanceof WhatsAppAgentHttpError && (error.status === 401 || error.status === 403)
}
