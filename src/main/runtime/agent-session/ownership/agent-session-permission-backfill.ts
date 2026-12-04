import type { AgentSessionStoreTransactions } from '../records/agent-session-store-transactions'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'

export type ManagedSessionPermission = {
  mode: 'full-access'
  fence: number
  workspaceId: string
}

/** Backfill once as the chat host installs; legacy chats used their agent's Arguments. */
export function backfillAgentSessionPermissionModes(
  store: AgentSessionStoreTransactions,
  ranWithFullAccess: (provider: string) => boolean,
  managedPermission?: (record: AgentSessionRecord) => 'full-access' | undefined
): Promise<void> {
  if (store.readOnly) {
    return Promise.resolve()
  }
  const fullAccess = new Map(
    [...new Set([...store.state.records.values()].map((record) => record.provider))].map(
      (provider) => [provider, ranWithFullAccess(provider)]
    )
  )
  const managed = new Map<string, ManagedSessionPermission>()
  for (const record of store.state.records.values()) {
    const mode = managedPermission?.(record)
    if (
      mode &&
      record.permissionMode !== mode &&
      record.lease.claimStatus === 'released' &&
      record.lease.ownerProcess === null &&
      record.lease.reservedSpawnToken === null &&
      !record.lease.unreconciled
    ) {
      managed.set(record.sessionId, {
        mode,
        fence: record.lease.runtimeFence,
        workspaceId: record.location.workspaceId
      })
    }
  }
  return store.command({ kind: 'permission-backfill', fullAccess, managed })
}
