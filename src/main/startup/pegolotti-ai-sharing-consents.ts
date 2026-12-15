import {
  PEGOLOTTI_AI_DISCLOSURE_VERSION,
  type PegolottiAiSharingStatus
} from '../../shared/pegolotti-ai-sharing'
import type { Store } from '../persistence/loading-store/store'

export function savePegolottiAiSharingDecision(
  store: Store,
  decision: { destinationKey: string; allowed: boolean }
): Promise<void> {
  const consents = Object.fromEntries(
    Object.entries(store.getSettings().pegolottiAiSharingConsents ?? {}).filter(
      ([key]) => key !== decision.destinationKey
    )
  )
  if (decision.allowed) {
    consents[decision.destinationKey] = {
      disclosureVersion: PEGOLOTTI_AI_DISCLOSURE_VERSION,
      grantedAt: new Date().toISOString()
    }
  }
  store.updateSettings({ pegolottiAiSharingConsents: consents }, { notifyListeners: true })
  return store.flushPendingOrThrowAsync()
}

/** Carries the owner's permission and finished setup to the account the owner switched to, when it
 *  sends to the provider and endpoint already allowed; another destination waits for the setup. */
export async function carryPegolottiAiSharingConsent(
  store: Store,
  before: PegolottiAiSharingStatus,
  after: PegolottiAiSharingStatus
): Promise<boolean> {
  const from = before.destinationKey
  const to = after.destinationKey
  if (!from || !to || from === to || !before.allowed || !after.canAuthorize) {
    return false
  }
  if (
    !after.allowed &&
    (after.providerName !== before.providerName || after.endpoint !== before.endpoint)
  ) {
    return false
  }
  if (!after.allowed) {
    await savePegolottiAiSharingDecision(store, { destinationKey: to, allowed: true })
  }
  const setup = store.getSettings().pegolottiAccessSetup
  if (setup?.destinationKey === from) {
    store.updateSettings(
      { pegolottiAccessSetup: { ...setup, destinationKey: to } },
      { notifyListeners: true }
    )
    await store.flushPendingOrThrowAsync()
  }
  return true
}
