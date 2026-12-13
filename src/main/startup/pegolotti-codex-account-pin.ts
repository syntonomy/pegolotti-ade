import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { pegolottiConfiguredCodexAccountId } from '../../shared/pegolotti-ai-account-plan'
import { normalizeCodexRuntimeSelection } from '../codex-accounts/account-management/runtime-selection'
import type { Store } from '../persistence/loading-store/store'

type PinSettings = Pick<
  GlobalSettings,
  | 'codexManagedAccounts'
  | 'activeCodexManagedAccountId'
  | 'activeCodexManagedAccountIdsByRuntime'
  | 'pegolottiAiAccountPlan'
  | 'pegolottiCodexComputerSignInChosen'
>

export type PegolottiCodexAccountPinPorts = {
  settings: () => PinSettings | null
  select: (accountId: string) => Promise<void>
  log: (message: string, fields: Record<string, unknown>) => void
}

/** Brings Pegolotti's agents back to the profile's saved account when the selection fell to this
 *  computer's own sign-in (~/.codex) without the owner choosing it. Returns whether it selected. */
export function createPegolottiCodexAccountPin(ports: PegolottiCodexAccountPinPorts) {
  // An account whose home refuses selection is retried only once its record changes.
  const refused = new Set<string>()
  return async (): Promise<boolean> => {
    const settings = ports.settings()
    if (!settings || normalizeCodexRuntimeSelection(settings).host !== null) {
      return false
    }
    const accountId = pegolottiConfiguredCodexAccountId(settings, null)
    const account = settings.codexManagedAccounts.find((entry) => entry.id === accountId)
    if (!account) {
      return false
    }
    const attempt = `${account.id}\0${account.updatedAt}`
    if (refused.has(attempt)) {
      return false
    }
    try {
      await ports.select(account.id)
    } catch (error) {
      refused.add(attempt)
      ports.log('[pegolotti] Compte IA du profil non sélectionnable.', { error })
      return false
    }
    const after = ports.settings()
    const selected = after !== null && normalizeCodexRuntimeSelection(after).host === account.id
    if (!selected) {
      refused.add(attempt)
    }
    ports.log('[pegolotti] Agents ramenés sur le compte IA du profil.', { selected })
    return selected
  }
}

/** Records the owner's own host pick, before the selection changes so a pin never undoes it. */
export function recordPegolottiCodexHostChoice(store: Store, accountId: string | null): void {
  if (!store.isPegolottiDesktopProfile?.()) {
    return
  }
  const settings = store.getSettings()
  const account = settings.codexManagedAccounts.find((entry) => entry.id === accountId)
  if (accountId !== null && (account?.managedHomeRuntime ?? 'host') !== 'host') {
    return
  }
  const chosen = accountId === null
  if (Boolean(settings.pegolottiCodexComputerSignInChosen) !== chosen) {
    store.updateSettings(
      { pegolottiCodexComputerSignInChosen: chosen || undefined },
      { notifyListeners: true }
    )
  }
}
