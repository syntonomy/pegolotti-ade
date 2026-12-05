import { randomUUID } from 'node:crypto'
import { WebSocket } from 'ws'
import type { SupplierBrowserCommand } from '../../../shared/pegolotti-browser-extension'

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void }

export class SupplierBrowserRequests {
  private readonly pending = new Map<string, Pending>()

  send(socket: WebSocket, command: SupplierBrowserCommand, signal?: AbortSignal): Promise<unknown> {
    const lifetime = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(45_000)])
      : AbortSignal.timeout(45_000)
    lifetime.throwIfAborted()
    const id = randomUUID()
    return new Promise((resolve, reject) => {
      const finish = (error?: Error, value?: unknown) => {
        this.pending.delete(id)
        lifetime.removeEventListener('abort', abort)
        if (error) {
          reject(error)
        } else {
          resolve(value)
        }
      }
      const abort = () => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'cancel', id }))
        }
        finish(new Error('Action navigateur interrompue. Vérifiez le résultat avant de reprendre.'))
      }
      this.pending.set(id, {
        resolve: (value) => finish(undefined, value),
        reject: (error) => finish(error)
      })
      lifetime.addEventListener('abort', abort, { once: true })
      if (lifetime.aborted) {
        abort()
        return
      }
      socket.send(JSON.stringify({ type: 'command', id, command }), (error) => {
        if (error) {
          finish(new Error('Le navigateur a été déconnecté pendant cette action.'))
        }
      })
    })
  }

  result(id: string, value: unknown, error?: string): void {
    const pending = this.pending.get(id)
    if (error !== undefined) {
      pending?.reject(new Error(error))
    } else {
      pending?.resolve(value)
    }
  }

  cancelAll(socket?: WebSocket): void {
    for (const [id, request] of this.pending) {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'cancel', id }))
      }
      request.reject(
        new Error('Connexion navigateur interrompue. Aucune action répétée automatiquement.')
      )
    }
    this.pending.clear()
  }
}
