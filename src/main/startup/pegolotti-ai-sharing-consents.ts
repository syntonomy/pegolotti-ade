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

/** Carries the owner's permission for the AI account plan to the destination a switch landed on;
 *  only the provider and endpoint the owner reviewed qualify, unless the owner allowed it already. */
export async function extendPegolottiAiAccountPlanConsent(
  store: Store,
  status: PegolottiAiSharingStatus
): Promise<boolean> {
  const plan = store.getSettings().pegolottiAiAccountPlan
  const destinationKey = status.destinationKey
  if (
    !plan ||
    !destinationKey ||
    !status.canAuthorize ||
    (status.allowed && plan.destinationKeys.includes(destinationKey))
  ) {
    return status.allowed
  }
  if (
    !status.allowed &&
    (plan.disclosureVersion !== PEGOLOTTI_AI_DISCLOSURE_VERSION ||
      status.providerName !== plan.providerName ||
      status.endpoint !== plan.endpoint)
  ) {
    return false
  }
  if (!plan.destinationKeys.includes(destinationKey)) {
    store.updateSettings(
      {
        pegolottiAiAccountPlan: {
          ...plan,
          destinationKeys: [...plan.destinationKeys, destinationKey]
        }
      },
      { notifyListeners: true }
    )
  }
  if (!status.allowed) {
    await savePegolottiAiSharingDecision(store, { destinationKey, allowed: true })
  }
  await store.flushPendingOrThrowAsync()
  return true
}
