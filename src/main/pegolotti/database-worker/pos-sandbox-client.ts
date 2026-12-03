import { join } from 'node:path'
import { getOrcaProfileDirectory } from '../../orca-profiles/profile-storage-paths'
import type { openPosSandboxStore, PosSandboxScope } from '../pos-sandbox-store'
import { PegolottiDatabaseClient } from './pegolotti-database-client'

const clients = new Map<string, PegolottiDatabaseClient>()

export function openPosSandboxExecutor(
  scope: PosSandboxScope
): ReturnType<typeof openPosSandboxStore> {
  const { profileId, userDataPath, assertAccess } = scope
  const root = join(getOrcaProfileDirectory(profileId, userDataPath), 'pegolotti-ade')
  let client = clients.get(root)
  if (!client) {
    client = new PegolottiDatabaseClient({ root }, undefined, undefined, 60_000)
    clients.set(root, client)
  }
  const storage = client
  return async (operation, input) => {
    assertAccess()
    const result = await storage.call(
      'pos',
      'execute',
      [{ profileId, userDataPath }, operation, input],
      assertAccess
    )
    assertAccess()
    return result
  }
}

export function disposePegolottiPosSandboxClients(): void {
  for (const client of clients.values()) {
    client.dispose()
  }
  clients.clear()
}
