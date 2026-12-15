import type { CodexManagedAccount } from './agent-accounts/managed-account-types'

export type PegolottiCodexAccountSettings = {
  codexManagedAccounts?: readonly Pick<
    CodexManagedAccount,
    'id' | 'managedHomeRuntime' | 'createdAt'
  >[]
  pegolottiCodexAccountId?: string
  pegolottiCodexComputerSignInChosen?: boolean
}

/** The saved host account Pegolotti's agents run on: the active one, else the one the owner last
 *  chose. Null means this computer's own sign-in (~/.codex), chosen or with no saved choice. */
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
  const isSaved = (id: string | null | undefined): id is string =>
    saved.some((account) => account.id === id)
  if (isSaved(activeAccountId)) {
    return activeAccountId
  }
  return isSaved(settings.pegolottiCodexAccountId) ? settings.pegolottiCodexAccountId : null
}
