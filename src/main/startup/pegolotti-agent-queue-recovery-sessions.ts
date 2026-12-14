import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { PegolottiQueueRecoveryPorts } from './pegolotti-agent-queue-recovery'

/** Bot, worker and coordinator chats on this host a recovery pass visits, and the same test for one. */
export function pegolottiAgentQueueRecoverySessions(
  owesWork: (sessionId: string) => boolean,
  coordinators: () => Promise<readonly { sessionId: string }[]>
): Pick<PegolottiQueueRecoveryPorts, 'sessionIds' | 'visits'> {
  let coordinatorIds = new Set<string>()
  const onThisHost = (id: string): boolean => {
    const store = getStructuredAgentSessionHost()?.deps.store
    const record = store?.getRecord(id)
    return !!record && record.location.executionHostId === store?.hostId && !record.sleptAt
  }
  return {
    async sessionIds() {
      const store = getStructuredAgentSessionHost()?.deps.store
      if (!store) {
        return []
      }
      coordinatorIds = new Set((await coordinators()).map((coordinator) => coordinator.sessionId))
      // A worker chat shown in a tab leaves the background list yet still owes its Dispatch.
      const ids = [
        ...store.listBackgroundSessionIds(),
        ...coordinatorIds,
        ...store.listVisibleSessionIds().filter(owesWork)
      ]
      return [...new Set(ids)].filter(onThisHost)
    },
    visits(sessionId) {
      const store = getStructuredAgentSessionHost()?.deps.store
      return (
        !!store &&
        onThisHost(sessionId) &&
        (store.isSessionInBackground(sessionId) ||
          store.isSessionTabVisible(sessionId) ||
          coordinatorIds.has(sessionId))
      )
    }
  }
}
