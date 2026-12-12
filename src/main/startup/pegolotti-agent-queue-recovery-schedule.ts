import { readPegolottiAiSharingStatus } from '../pegolotti/ai-sharing-authorization'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import {
  createPegolottiAgentQueueRecovery,
  type PegolottiQueueRecoveryTrigger
} from './pegolotti-agent-queue-recovery'

const PERIODIC_MS = 5 * 60_000
const ACCOUNTS_THROTTLE_MS = 30_000

let active: { wake: (trigger: PegolottiQueueRecoveryTrigger) => void; stop: () => void } | null =
  null

export function wakePegolottiAgentQueueRecovery(trigger: PegolottiQueueRecoveryTrigger): void {
  active?.wake(trigger)
}

export function stopPegolottiAgentQueueRecovery(): void {
  active?.stop()
  active = null
}

/** Bot, worker and connector-coordinator chats of the active Pegolotti profile, on this host. */
export function startPegolottiAgentQueueRecovery(
  runtime: OrcaRuntimeService,
  profileId: string,
  coordinators: () => Promise<readonly { sessionId: string }[]>,
  current: () => boolean
): void {
  stopPegolottiAgentQueueRecovery()
  const profileStore = state.store
  const live = () => current() && state.store === profileStore && !!profileStore
  const recover = createPegolottiAgentQueueRecovery({
    host: () => (live() ? getStructuredAgentSessionHost() : null),
    async sessionIds() {
      const host = getStructuredAgentSessionHost()
      if (!host) {
        return []
      }
      const ids = [
        ...host.deps.store.listBackgroundSessionIds(),
        ...(await coordinators()).map((coordinator) => coordinator.sessionId)
      ]
      return [...new Set(ids)].filter((id) => {
        const record = host.deps.store.getRecord(id)
        return record?.location.executionHostId === host.deps.store.hostId && !record.sleptAt
      })
    },
    async accountReading(sessionId) {
      const host = getStructuredAgentSessionHost()
      const record = host?.deps.store.getRecord(sessionId)
      const usage = host?.deps.usageLimitAutoContinue?.accountUsage
      if (!host || !record || !usage || record.location.wslDistro !== null) {
        return null
      }
      const home = (await host.deps.launchAccountHome?.(record)) ?? record.accountHome
      const account = (await usage(record.provider, home))?.account
      // The poller can be idle without a viewer; a paused agent still needs fresh readings.
      account?.refresh(PERIODIC_MS)
      return account?.read() ?? null
    },
    async sharingAllowed(sessionId) {
      const record = getStructuredAgentSessionHost()?.deps.store.getRecord(sessionId)
      if (!record || !profileStore || !live()) {
        return false
      }
      const context = await runtime.pegolottiAiSharingContext({
        profileId,
        agent: record.provider,
        sessionId,
        workspaceId: record.location.workspaceId
      })
      const status = await readPegolottiAiSharingStatus(
        profileId,
        context,
        profileStore.getSettings()
      )
      return live() && status.allowed
    },
    now: Date.now,
    log: (message, fields) => console.info(message, fields)
  })
  let running: Promise<void> | null = null
  let pending: PegolottiQueueRecoveryTrigger | null = null
  let accountsAt = 0
  const wake = (trigger: PegolottiQueueRecoveryTrigger): void => {
    if (!live()) {
      return
    }
    if (running) {
      pending = trigger
      return
    }
    running = recover(trigger)
      .catch((error: unknown) => console.warn('[pegolotti] Reprise des files impossible.', error))
      .finally(() => {
        running = null
        const next = pending
        pending = null
        if (next) {
          wake(next)
        }
      })
  }
  const timer = setInterval(() => wake('periodic'), PERIODIC_MS)
  timer.unref?.()
  let unsubscribeAccounts = (): void => {}
  try {
    unsubscribeAccounts = runtime.onAccountsChanged(() => {
      const now = Date.now()
      if (now - accountsAt >= ACCOUNTS_THROTTLE_MS) {
        accountsAt = now
        wake('accounts')
      }
    })
  } catch {
    // Account services are absent on this runtime; the periodic pass still runs.
  }
  active = {
    wake,
    stop: () => {
      clearInterval(timer)
      unsubscribeAccounts()
    }
  }
  wake('startup')
}
