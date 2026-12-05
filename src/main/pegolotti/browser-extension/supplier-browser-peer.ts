import { WebSocket } from 'ws'
import { z } from 'zod'
import type { PegolottiBrowserExtensionStatus } from '../../../shared/pegolotti-browser-extension'

const resultSchema = z.discriminatedUnion('ok', [
  z.object({
    type: z.literal('result'),
    id: z.string().uuid(),
    ok: z.literal(true),
    result: z.unknown()
  }),
  z.object({
    type: z.literal('result'),
    id: z.string().uuid(),
    ok: z.literal(false),
    error: z.string().max(500)
  })
])

type BrowserPeerPorts = {
  isCurrent: () => boolean
  isConnected: () => boolean
  authenticate: (message: unknown) => Promise<string | undefined>
  connected: () => PegolottiBrowserExtensionStatus['device']
  disconnected: () => void
  revoke: () => Promise<unknown>
  result: (id: string, value: unknown, error?: string) => void
}

export function attachSupplierBrowserPeer(client: WebSocket, ports: BrowserPeerPorts): void {
  let authenticated = false,
    authenticating = false,
    lastSeen = Date.now()
  const timeout = setTimeout(() => {
    if (!authenticated) {
      client.terminate()
    }
  }, 10_000)
  const heartbeat = setInterval(() => {
    if (!ports.isCurrent() || Date.now() - lastSeen > 65_000) {
      client.terminate()
    }
  }, 20_000)
  client.on('error', () => client.terminate())
  client.on('close', () => {
    clearTimeout(timeout)
    clearInterval(heartbeat)
    ports.disconnected()
  })
  client.on('message', (raw, binary) => {
    const bytes = Array.isArray(raw)
      ? Buffer.concat(raw)
      : Buffer.isBuffer(raw)
        ? raw
        : Buffer.from(raw)
    if (binary || (!authenticated && bytes.length > 2_000)) {
      client.terminate()
      return
    }
    let message: unknown
    try {
      message = JSON.parse(bytes.toString())
    } catch {
      client.terminate()
      return
    }
    if (!authenticated) {
      if (authenticating) {
        client.terminate()
        return
      }
      authenticating = true
      void ports
        .authenticate(message)
        .then((token) => {
          if (!ports.isCurrent() || client.readyState !== WebSocket.OPEN) {
            client.terminate()
            return
          }
          const device = ports.connected()
          authenticated = true
          clearTimeout(timeout)
          client.send(JSON.stringify({ type: 'ready', device, ...(token ? { token } : {}) }))
        })
        .catch(() => client.close(1008, 'Appairage requis'))
      return
    }
    if (!ports.isCurrent() || !ports.isConnected()) {
      client.terminate()
      return
    }
    lastSeen = Date.now()
    const type =
      typeof message === 'object' && message !== null && 'type' in message
        ? message.type
        : undefined
    if (type === 'ping') {
      client.send(JSON.stringify({ type: 'pong' }))
      return
    }
    if (type === 'disconnect') {
      void ports.revoke().catch(() => client.terminate())
      return
    }
    const result = resultSchema.safeParse(message)
    if (!result.success) {
      client.close(1008, 'Message invalide')
      return
    }
    ports.result(
      result.data.id,
      result.data.ok ? result.data.result : undefined,
      result.data.ok ? undefined : result.data.error
    )
  })
}
