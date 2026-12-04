import type { SupplierLoginDestinationStore as Store } from '../supplier-login-destination-store'
import { PegolottiDatabaseClient } from './pegolotti-database-client'
import type { AsyncDatabaseMethods } from './pegolotti-database-protocol'

const clients = new Map<string, PegolottiDatabaseClient>()
type Remote = AsyncDatabaseMethods<Store, keyof Store>
export class SupplierLoginDestinationStore {
  readonly readLoginDestination: Remote['readLoginDestination']
  readonly rememberLoginDestination: Remote['rememberLoginDestination']
  constructor(root: string) {
    let client = clients.get(root)
    if (!client) {
      client = new PegolottiDatabaseClient({ root })
      clients.set(root, client)
    }
    const methods = client.methods<Store, keyof Remote>('supplierLoginDestinations', [
      'readLoginDestination',
      'rememberLoginDestination'
    ])
    this.readLoginDestination = methods.readLoginDestination
    this.rememberLoginDestination = methods.rememberLoginDestination
  }
}
export function disposeSupplierLoginDestinationStorage(root: string): void {
  clients.get(root)?.dispose()
  clients.delete(root)
}
