import { normalizeCodexRuntimeSelection } from '../codex-accounts/account-management/runtime-selection'
import { pegolottiConfiguredCodexAccountId } from '../../shared/pegolotti-ai-account-plan'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { Store } from '../persistence/loading-store/store'
import { readPegolottiAiSharingStatus } from '../pegolotti/ai-sharing-authorization'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PegolottiAiAccountFallbackPorts } from './pegolotti-ai-account-fallback'
import { extendPegolottiAiAccountPlanConsent } from './pegolotti-ai-sharing-consents'

const FRESH_READING_MS = 30 * 60_000

/** The fallback's view of this profile's Codex accounts, usage and sharing permission. */
export function pegolottiAiAccountFallbackPorts(input: {
  runtime: OrcaRuntimeService
  profileId: string
  store: Store
  live: () => boolean
}): PegolottiAiAccountFallbackPorts {
  const { runtime, profileId, store, live } = input
  return {
    plan: () => (live() ? (store.getSettings().pegolottiAiAccountPlan ?? null) : null),
    activeAccountId: () => normalizeCodexRuntimeSelection(store.getSettings()).host,
    computerSignIn: () => {
      const settings = store.getSettings()
      return (
        pegolottiConfiguredCodexAccountId(
          settings,
          normalizeCodexRuntimeSelection(settings).host
        ) === null
      )
    },
    async readings() {
      const rateLimits = runtime.getUsageRateLimits()
      if (!rateLimits) {
        return new Map()
      }
      await rateLimits.fetchInactiveCodexAccountsOnOpen().catch(() => undefined)
      const now = Date.now()
      return new Map(
        rateLimits
          .getState()
          .inactiveCodexAccounts.filter(
            (usage) => !usage.isFetching && now - usage.updatedAt < FRESH_READING_MS
          )
          .map((usage) => [usage.accountId, usage.rateLimits])
      )
    },
    async select(accountId) {
      if (live()) {
        await runtime.selectCodexAccount(accountId)
      }
    },
    async authorize(sessionId) {
      const record = getStructuredAgentSessionHost()?.deps.store.getRecord(sessionId)
      if (!record || !live()) {
        return 'unavailable'
      }
      // The chat's own destination, then a new chat's in its folder, which setup checks.
      for (const scope of [
        { sessionId, workspaceId: record.location.workspaceId },
        { workspaceId: record.location.workspaceId }
      ]) {
        const context = await runtime.pegolottiAiSharingContext({
          profileId,
          agent: record.provider,
          ...scope
        })
        const status = await readPegolottiAiSharingStatus(profileId, context, store.getSettings())
        // An unresolved destination is often a slow or restarting Codex probe, not a refusal.
        if (!live() || (!status.allowed && status.reason === 'unresolved-provider')) {
          return 'unavailable'
        }
        if (!(await extendPegolottiAiAccountPlanConsent(store, status))) {
          return 'refused'
        }
      }
      return 'allowed'
    },
    now: Date.now,
    log: (message, fields) => console.info(message, fields)
  }
}
