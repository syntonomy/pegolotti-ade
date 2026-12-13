import type { CodexManagedAccount } from './agent-accounts/managed-account-types'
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

export type PegolottiCodexAccountSettings = {
  codexManagedAccounts?: readonly Pick<
    CodexManagedAccount,
    'id' | 'managedHomeRuntime' | 'createdAt'
  >[]
  pegolottiAiAccountPlan?: PegolottiAiAccountPlan
  pegolottiCodexComputerSignInChosen?: boolean
}

export function pegolottiCodexAccountOrder(plan: PegolottiAiAccountPlan): (string | null)[] {
  return [plan.primaryCodexAccountId, ...plan.backupCodexAccountIds]
}

/** The saved host account Pegolotti's agents run on: the plan's main account, chosen in the profile
 *  setup. Null means this computer's own sign-in (~/.codex), when the plan names it or the owner
 *  picked it, or when no plan names a saved account. */
export function pegolottiConfiguredCodexAccountId(
  settings: PegolottiCodexAccountSettings,
  activeAccountId: string | null
): string | null {
  if (settings.pegolottiCodexComputerSignInChosen) {
    return null
  }
  const saved = (settings.codexManagedAccounts ?? []).filter(
    (account) => (account.managedHomeRuntime ?? 'host') === 'host'
  )
  const isSaved = (id: string | null): id is string => saved.some((account) => account.id === id)
  if (isSaved(activeAccountId)) {
    return activeAccountId
  }
  const primary = settings.pegolottiAiAccountPlan?.primaryCodexAccountId ?? null
  return isSaved(primary) ? primary : null
}

/** The account shown and kept as the main one: the plan's while it runs one of the plan's accounts. */
export function pegolottiPrimaryCodexAccountId(
  settings: PegolottiCodexAccountSettings,
  activeAccountId: string | null
): string | null {
  const plan = settings.pegolottiAiAccountPlan
  const primary =
    plan && pegolottiCodexAccountOrder(plan).includes(activeAccountId)
      ? plan.primaryCodexAccountId
      : activeAccountId
  return primary ?? pegolottiConfiguredCodexAccountId(settings, activeAccountId)
}
