import { parentPort } from 'node:worker_threads'
import { installWorkerSendLedger } from '../../worker-threads/worker-send-ledger'
import { createPegolottiDatabaseDispatcher } from './pegolotti-database-dispatch'
import type { PegolottiDatabaseRequest } from './pegolotti-database-protocol'

installWorkerSendLedger('pegolotti-database')
const port = parentPort
if (!port) {
  throw new Error('Le stockage Pegolotti doit être lancé dans un worker.')
}
const handle = createPegolottiDatabaseDispatcher((message) => port.postMessage(message))
let pending = Promise.resolve()
port.on('message', (request: PegolottiDatabaseRequest) => {
  pending = pending.then(async () => {
    const response = await handle(request)
    try {
      port.postMessage(response)
    } catch {
      port.postMessage({
        id: request.id,
        ok: false,
        error: 'Le résultat du stockage Pegolotti ne peut pas être transmis.',
        events: []
      })
    }
  })
})
