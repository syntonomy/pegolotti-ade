import type { Server } from 'node:http'
import type { WebSocket, WebSocketServer } from 'ws'

export async function listenSupplierBrowserSocket(
  http: Server,
  sockets: WebSocketServer,
  preferredPort: number,
  isCurrent: () => boolean,
  connect: (client: WebSocket, origin: string) => void
): Promise<number> {
  let boundPort = preferredPort
  http.on('upgrade', (request, socket, head) => {
    const origin = request.headers.origin
    if (
      !isCurrent() ||
      request.url !== '/pegolotti-browser' ||
      request.headers.host !== `127.0.0.1:${boundPort}` ||
      !origin ||
      !/^chrome-extension:\/\/[a-p]{32}$/.test(origin)
    ) {
      socket.destroy()
      return
    }
    sockets.handleUpgrade(request, socket, head, (client) => connect(client, origin))
  })
  const listen = (port: number) =>
    new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => reject(error)
      http.once('error', onError)
      http.listen(port, '127.0.0.1', () => {
        http.off('error', onError)
        resolve()
      })
    })
  try {
    await listen(preferredPort)
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EADDRINUSE')) {
      throw error
    }
    await listen(0)
  }
  const address = http.address()
  if (!address || typeof address === 'string') {
    throw new Error('Transport Chrome indisponible.')
  }
  boundPort = address.port
  return boundPort
}
