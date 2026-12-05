import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import { z } from 'zod'
import { attachSupplierBrowserPeer } from './supplier-browser-peer'
import { listenSupplierBrowserSocket } from './supplier-browser-listener'
import { SupplierBrowserRequests } from './supplier-browser-requests'
import type {
  PegolottiBrowserExtensionMode,
  PegolottiBrowserExtensionStatus,
  PegolottiBrowserPairing,
  SupplierBrowserCommand
} from '../../../shared/pegolotti-browser-extension'
import {
  SupplierBrowserPreferenceStore,
  type SupplierBrowserPreferences
} from './supplier-browser-preferences'

const helloSchema = z.object({
  type: z.literal('hello'),
  token: z.string().regex(/^[a-f0-9]{64}$/),
  name: z.string().trim().min(1).max(80)
})
const tokenDigest = (token: string) => createHash('sha256').update(token).digest('hex')
const matchesToken = (token: string, hash: string) =>
  timingSafeEqual(Buffer.from(tokenDigest(token), 'hex'), Buffer.from(hash, 'hex'))

export class SupplierBrowserBridge {
  private readonly http: Server = createServer((_request, response) => {
    response.writeHead(404).end()
  })
  private readonly sockets = new WebSocketServer({ noServer: true, maxPayload: 46 * 1024 * 1024 })
  private readonly requests = new SupplierBrowserRequests()
  private socket: WebSocket | undefined
  private pairing: { tokenHash: string; expiresAt: number } | undefined
  private closed = false
  private generation = 0
  private saving = Promise.resolve()
  private modeChanges = 0
  private revoking = false
  private mayChange = () => true
  private listening = false
  private identityChanged = () => {}

  private constructor(
    private readonly store: SupplierBrowserPreferenceStore,
    private preferences: SupplierBrowserPreferences,
    private readonly isCurrent: () => boolean
  ) {}

  static async open(directory: string, isCurrent: () => boolean): Promise<SupplierBrowserBridge> {
    const store = new SupplierBrowserPreferenceStore(directory)
    let preferences: SupplierBrowserPreferences
    try {
      preferences = await store.read()
    } catch {
      console.warn('[pegolotti] Configuration du navigateur indisponible.')
      return new SupplierBrowserBridge(
        store,
        { version: 1, mode: 'extension', port: 0, device: null },
        isCurrent
      )
    }
    const bridge = new SupplierBrowserBridge(store, preferences, isCurrent)
    try {
      await bridge.listen()
      bridge.listening = true
    } catch {
      bridge.http.close()
      console.warn('[pegolotti] Transport du navigateur indisponible.')
    }
    return bridge
  }

  get epoch(): number {
    return this.generation
  }

  setChangeGuard(mayChange: () => boolean, identityChanged = () => {}): void {
    this.mayChange = mayChange
    this.identityChanged = identityChanged
  }

  status(): PegolottiBrowserExtensionStatus {
    const { device } = this.preferences
    return {
      available: this.listening && !this.closed && this.isCurrent(),
      mode: this.preferences.mode,
      connected: !this.closed && this.isCurrent() && this.socket?.readyState === WebSocket.OPEN,
      device: device ? { id: device.id, name: device.name, pairedAt: device.pairedAt } : null
    }
  }

  async setMode(mode: PegolottiBrowserExtensionMode): Promise<PegolottiBrowserExtensionStatus> {
    this.assertCurrent()
    if (mode !== this.preferences.mode) {
      this.assertCanChange()
      this.modeChanges++
      this.disconnect()
      try {
        await this.save((preferences) => ({ ...preferences, mode }), true)
        this.identityChanged()
      } finally {
        this.modeChanges--
      }
    }
    return this.status()
  }

  createPairing(): PegolottiBrowserPairing {
    this.assertCurrent()
    if (!this.listening) {
      throw new Error('Redémarrez Pegolotti pour rétablir la connexion au navigateur.')
    }
    const token = randomBytes(32).toString('hex')
    const expiresAt = Date.now() + 10 * 60 * 1000
    this.pairing = { tokenHash: tokenDigest(token), expiresAt }
    const code = Buffer.from(
      JSON.stringify({
        version: 1,
        endpoint: `ws://127.0.0.1:${this.preferences.port}/pegolotti-browser`,
        token
      })
    ).toString('base64url')
    return { code, expiresAt }
  }

  async revoke(): Promise<PegolottiBrowserExtensionStatus> {
    this.assertCurrent()
    this.pairing = undefined
    this.revoking = true
    this.disconnect()
    try {
      await this.save((preferences) => ({ ...preferences, device: null }))
      this.identityChanged()
    } finally {
      this.revoking = false
    }
    return this.status()
  }

  async command(command: SupplierBrowserCommand, signal?: AbortSignal): Promise<unknown> {
    this.assertCurrent()
    const socket = this.socket
    if (
      this.modeChanges ||
      this.preferences.mode !== 'extension' ||
      socket?.readyState !== WebSocket.OPEN
    ) {
      throw new Error('Ouvrez Chrome et connectez l’extension Pegolotti dans Connexions.')
    }
    return this.requests.send(socket, command, signal)
  }

  close(): void {
    this.closed = true
    this.pairing = undefined
    this.disconnect()
    for (const socket of this.sockets.clients) {
      socket.terminate()
    }
    this.sockets.close()
    this.http.close()
  }

  private assertCurrent(): void {
    if (this.closed || !this.isCurrent()) {
      throw new Error('Le profil Pegolotti a changé.')
    }
  }

  private save(
    change: (preferences: SupplierBrowserPreferences) => SupplierBrowserPreferences,
    guarded = false
  ): Promise<void> {
    const next = this.saving
      .catch(() => {})
      .then(async () => {
        this.assertCurrent()
        if (guarded) {
          this.assertCanChange()
        }
        const previous = this.preferences
        const preferences = change(this.preferences)
        await this.store.save(preferences)
        try {
          this.assertCurrent()
          if (guarded) {
            this.assertCanChange()
          }
        } catch (error) {
          await this.store.save(previous)
          throw error
        }
        this.preferences = preferences
      })
    this.saving = next
    return next
  }

  private assertCanChange(): void {
    if (!this.mayChange()) {
      throw new Error(
        'Terminez les opérations fournisseur en cours avant de changer de navigateur.'
      )
    }
  }

  private disconnect(): void {
    this.generation++
    const socket = this.socket
    this.failPending()
    this.socket = undefined
    socket?.close(1000, 'Connexion terminée')
  }

  private failPending(): void {
    this.requests.cancelAll(this.socket)
  }

  private async listen(): Promise<void> {
    this.preferences.port = await listenSupplierBrowserSocket(
      this.http,
      this.sockets,
      this.preferences.port,
      () => !this.closed && this.isCurrent(),
      (client, origin) => this.accept(client, origin)
    )
    await this.store.save(this.preferences)
  }

  private accept(client: WebSocket, origin: string): void {
    let epoch = this.generation
    attachSupplierBrowserPeer(client, {
      isCurrent: () =>
        !this.closed && !this.revoking && this.isCurrent() && epoch === this.generation,
      isConnected: () => this.socket === client,
      authenticate: (message) => this.authenticate(message, origin),
      connected: () => {
        this.disconnect()
        epoch = this.generation
        this.socket = client
        return this.status().device
      },
      disconnected: () => {
        if (this.socket === client) {
          this.disconnect()
        }
      },
      revoke: () => this.revoke(),
      result: (id, value, error) => this.requests.result(id, value, error)
    })
  }

  private async authenticate(message: unknown, origin: string): Promise<string | undefined> {
    this.assertCurrent()
    if (this.revoking) {
      throw new Error('Appairage révoqué.')
    }
    const hello = helloSchema.parse(message)
    const device = this.preferences.device
    if (device?.origin === origin && matchesToken(hello.token, device.tokenHash)) {
      return undefined
    }
    const pairing = this.pairing
    if (
      !pairing ||
      pairing.expiresAt <= Date.now() ||
      !matchesToken(hello.token, pairing.tokenHash)
    ) {
      throw new Error('Appairage expiré.')
    }
    this.pairing = undefined
    this.assertCanChange()
    const token = randomBytes(32).toString('hex')
    const replacement = {
      id: randomUUID(),
      name: hello.name,
      pairedAt: Date.now(),
      tokenHash: tokenDigest(token),
      origin
    }
    await this.save((preferences) => ({ ...preferences, device: replacement }), true)
    this.identityChanged()
    return token
  }
}
