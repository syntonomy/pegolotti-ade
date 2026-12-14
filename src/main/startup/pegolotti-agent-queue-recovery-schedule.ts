import { readPegolottiAiSharingStatus } from '../pegolotti/ai-sharing-authorization'
import {
  getStructuredAgentSessionHost,
  onStructuredAgentSessionHostChanged
} from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { findActiveDispatchForAssigneeSession } from '../runtime/orchestration/db/dispatch-depth'
import { setUsageLimitProductContinue } from '../runtime/agent-session/installation/usage-limit-product-continue'
import { mainProcessState as state } from './main-process-state'
import {
  createPegolottiAgentQueueRecovery,
  type PegolottiQueueRecoveryTrigger
} from './pegolotti-agent-queue-recovery'
import { createPegolottiAiAccountFallback } from './pegolotti-ai-account-fallback'
import { pegolottiAiAccountFallbackPorts } from './pegolotti-ai-account-fallback-ports'
import { createPegolottiCodexAccountPin } from './pegolotti-codex-account-pin'
import { setPegolottiCodexLaunchPin } from './pegolotti-codex-launch-guard'
import { extendPegolottiAiAccountPlanConsent } from './pegolotti-ai-sharing-consents'
import { resolveCodexHomeOwnerAccountId } from '../codex/configuration/homes/codex-pane-launch-account'
import { getSystemCodexHomePath } from '../codex/configuration/homes/codex-home-paths'
import { agentSessionAccountHomePath } from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { normalizeCodexRuntimeSelection } from '../codex-accounts/account-management/runtime-selection'

const PERIODIC_MS = 5 * 60_000
const PERIODIC_MAX_MS = 30 * 60_000
const ACCOUNTS_THROTTLE_MS = 30_000

// Registered by the main entry: the waker reaches modules that already import this one.
let wakeQuotaHeldWork: (profileId: string) => void = () => {}
export function registerPegolottiQuotaHeldWorkWaker(waker: (profileId: string) => void): void {
  wakeQuotaHeldWork = waker
}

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
  // An agent's tabless chat owing delegated work is continued after a usage limit without the
  // person's setting: nobody watches it to press Continue.
  const owesWork = (sessionId: string): boolean => {
    const host = getStructuredAgentSessionHost()
    if (!live() || !host?.deps.store.isSessionInBackground(sessionId)) {
      return false
    }
    try {
      return !!findActiveDispatchForAssigneeSession(runtime.getOrchestrationDb(), sessionId)
    } catch {
      return false
    }
  }
  setUsageLimitProductContinue(owesWork)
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
    owesWork,
    launchedAccountId(sessionId) {
      const record = getStructuredAgentSessionHost()?.deps.store.getRecord(sessionId)
      const home = agentSessionAccountHomePath(record?.accountHome ?? null)
      if (!profileStore || !record || record.provider !== 'codex' || !home) {
        return undefined
      }
      return resolveCodexHomeOwnerAccountId({
        launchCodexHomePath: home,
        systemCodexHomePath: getSystemCodexHomePath(),
        settings: profileStore.getSettings(),
        target: record.location.wslDistro
          ? { runtime: 'wsl', wslDistro: record.location.wslDistro }
          : { runtime: 'host' }
      })
    },
    switchAccount: profileStore
      ? createPegolottiAiAccountFallback(
          pegolottiAiAccountFallbackPorts({ runtime, profileId, store: profileStore, live })
        )
      : undefined,
    now: Date.now,
    log: (message, fields) => console.info(message, fields)
  })
  // Runs before every pass and every Codex chat launch, so none lands on the owner's personal Codex.
  const pinAccount = createPegolottiCodexAccountPin({
    settings: () => (live() && profileStore ? profileStore.getSettings() : null),
    async select(accountId) {
      await runtime.selectCodexAccount(accountId)
    },
    async authorize() {
      if (!profileStore || !live()) {
        return 'unavailable'
      }
      const context = await runtime.pegolottiAiSharingContext({ profileId, agent: 'codex' })
      const status = await readPegolottiAiSharingStatus(
        profileId,
        context,
        profileStore.getSettings()
      )
      if (!live() || (!status.allowed && status.reason === 'unresolved-provider')) {
        return 'unavailable'
      }
      return (await extendPegolottiAiAccountPlanConsent(profileStore, status))
        ? 'allowed'
        : 'refused'
    },
    forgetComputerSignInChoice() {
      if (profileStore && live()) {
        profileStore.updateSettings(
          { pegolottiCodexComputerSignInChosen: undefined },
          { notifyListeners: true }
        )
      }
    },
    log: (message, fields) => console.info(message, fields)
  })
  setPegolottiCodexLaunchPin(pinAccount)
  let running: Promise<void> | null = null
  let pending: PegolottiQueueRecoveryTrigger | null = null
  let accountsAt = 0
  let accountsTimer: ReturnType<typeof setTimeout> | null = null
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let retryMs = PERIODIC_MS
  // Re-checks only while a failed queue is held, backing off; a new push signal resets the cadence.
  const arm = (held: boolean, trigger: PegolottiQueueRecoveryTrigger): void => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (!held || stopped || !live()) {
      retryMs = PERIODIC_MS
      return
    }
    const delay = trigger === 'periodic' ? retryMs : PERIODIC_MS
    retryMs = Math.min(delay * 2, PERIODIC_MAX_MS)
    timer = setTimeout(() => {
      timer = null
      wake('periodic')
    }, delay)
    timer.unref?.()
  }
  const wake = (trigger: PegolottiQueueRecoveryTrigger): void => {
    if (stopped || !live()) {
      return
    }
    if (running) {
      pending = trigger
      return
    }
    running = pinAccount()
      .catch((error: unknown) => {
        console.warn('[pegolotti] Compte IA du profil non vérifié.', error)
      })
      .then(() => recover(trigger))
      .then(
        (held) => arm(held, trigger),
        (error: unknown) => {
          console.warn('[pegolotti] Reprise des files impossible.', error)
          arm(true, trigger)
        }
      )
      .finally(() => {
        running = null
        const next = pending
        pending = null
        if (next) {
          wake(next)
        }
      })
  }
  let unsubscribeFailures = (): void => {}
  const watchFailures = (): void => {
    unsubscribeFailures()
    unsubscribeFailures =
      getStructuredAgentSessionHost()?.subscribeTurnCompletions({
        id: 'pegolotti-agent-queue-recovery',
        emit: (event) => {
          if (event.type === 'completion' && event.completion.outcome === 'failure') {
            wake('turn-failed')
          }
        }
      }) ?? ((): void => {})
  }
  watchFailures()
  const unsubscribeHost = onStructuredAgentSessionHostChanged(() => {
    watchFailures()
    wake('startup')
  })
  // Another Codex account frees the work its spent quota held, without waiting for that reset.
  const selectionOf = (settings: GlobalSettings): string =>
    JSON.stringify([
      normalizeCodexRuntimeSelection(settings),
      settings.pegolottiCodexComputerSignInChosen === true
    ])
  let selection = profileStore ? selectionOf(profileStore.getSettings()) : ''
  const unsubscribeSettings =
    profileStore?.onSettingsChanged((_updates, settings) => {
      const next = selectionOf(settings)
      if (next === selection || !live()) {
        return
      }
      selection = next
      wake('accounts')
      wakeQuotaHeldWork(profileId)
    }) ?? ((): void => {})
  let unsubscribeAccounts = (): void => {}
  try {
    // Throttled, never dropped: a burst ends with one wake that sees the last change.
    const wakeForAccounts = (): void => {
      accountsTimer = null
      accountsAt = Date.now()
      wake('accounts')
    }
    unsubscribeAccounts = runtime.onAccountsChanged(() => {
      const wait = accountsAt + ACCOUNTS_THROTTLE_MS - Date.now()
      if (wait <= 0) {
        wakeForAccounts()
      } else if (!accountsTimer) {
        accountsTimer = setTimeout(wakeForAccounts, wait)
        accountsTimer.unref?.()
      }
    })
  } catch {
    // Account services are absent on this runtime; failed turns and held retries still wake it.
  }
  active = {
    wake,
    stop: () => {
      stopped = true
      if (timer) {
        clearTimeout(timer)
      }
      if (accountsTimer) {
        clearTimeout(accountsTimer)
      }
      setPegolottiCodexLaunchPin(null)
      setUsageLimitProductContinue(null)
      unsubscribeHost()
      unsubscribeFailures()
      unsubscribeSettings()
      unsubscribeAccounts()
    }
  }
  wake('startup')
}
