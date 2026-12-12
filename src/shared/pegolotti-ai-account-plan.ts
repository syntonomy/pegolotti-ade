import type { PEGOLOTTI_AI_DISCLOSURE_VERSION } from './pegolotti-ai-sharing'

/** The owner's AI accounts: the main one and the backup Pegolotti may switch to on a spent quota.
 *  The sharing permission given for the main account covers the backup at the same provider. */
export type PegolottiAiAccountPlan = {
  /** Null is the ChatGPT sign-in of this computer (no saved account). */
  primaryCodexAccountId: string | null
  backupCodexAccountIds: string[]
  providerName: string
  endpoint: string | null
  disclosureVersion: typeof PEGOLOTTI_AI_DISCLOSURE_VERSION
  /** Destinations this plan was authorized for; each switch adds the one it lands on. */
  destinationKeys: string[]
  decidedAt: string
}

export function pegolottiCodexAccountOrder(plan: PegolottiAiAccountPlan): (string | null)[] {
  return [plan.primaryCodexAccountId, ...plan.backupCodexAccountIds]
}
