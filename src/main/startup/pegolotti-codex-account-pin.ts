import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { pegolottiConfiguredCodexAccountId } from '../../shared/pegolotti-codex-account-choice'
import { normalizeCodexRuntimeSelection } from '../codex-accounts/account-management/runtime-selection'
import type { Store } from '../persistence/loading-store/store'

type PinSettings = Pick<
  GlobalSettings,
  | 'codexManagedAccounts'
  | 'activeCodexManagedAccountId'
  | 'activeCodexManagedAccountIdsByRuntime'
  | 'pegolottiCodexAccountId'
  | 'pegolottiCodexComputerSignInChosen'
>

export type PegolottiCodexAccountPinPorts = {
  settings: () => PinSettings | null
  select: (accountId: string) => Promise<void>
  /** Forgets an earlier pick of this computer's sign-in once a saved account runs instead. */
  forgetComputerSignInChoice: () => void
  log: (message: string, fields: Record<string, unknown>) => void
}

/** Brings Pegolotti's agents back to the profile's saved account when the selection fell to this
 *  computer's own sign-in (~/.codex) without the owner choosing it. Returns whether it selected. */
export function createPegolottiCodexAccountPin(ports: PegolottiCodexAccountPinPorts) {
  // An account whose home refuses selection is retried only once its record changes.
  const refused = new Set<string>()
  let running: Promise<boolean> | null = null

  const pin = async (): Promise<boolean> => {
    const settings = ports.settings()
    // The owner's own pick in flight decides; the next pass sees where it landed.
    if (!settings || hostChoicesInFlight > 0) {
      return false
    }
    const host = normalizeCodexRuntimeSelection(settings).host
    if (host !== null) {
      if (settings.pegolottiCodexComputerSignInChosen) {
        ports.forgetComputerSignInChoice()
      }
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
    // The sharing guard holds the agents until that account's destination is allowed.
    ports.log('[pegolotti] Agents ramenés sur le compte IA du profil.', { selected })
    return selected
  }

  return (): Promise<boolean> => {
    running ??= pin().finally(() => {
      running = null
    })
    return running
  }
}

let hostChoicesInFlight = 0

/** Runs the owner's own host pick, recorded before the selection changes so a pin never undoes it
 *  and taken back when that selection fails. */
export async function withPegolottiCodexHostChoice<T>(
  store: Store,
  accountId: string | null,
  select: () => Promise<T>
): Promise<T> {
  const undo = recordPegolottiCodexHostChoice(store, accountId)
  hostChoicesInFlight += 1
  try {
    return await select()
  } catch (error) {
    undo?.()
    throw error
  } finally {
    hostChoicesInFlight -= 1
  }
}

function recordPegolottiCodexHostChoice(
  store: Store,
  accountId: string | null
): (() => void) | undefined {
  if (!store.isPegolottiDesktopProfile?.()) {
    return undefined
  }
  const settings = store.getSettings()
  const account = settings.codexManagedAccounts.find((entry) => entry.id === accountId)
  if (accountId !== null && (account?.managedHomeRuntime ?? 'host') !== 'host') {
    return undefined
  }
  const prior = {
    pegolottiCodexComputerSignInChosen: settings.pegolottiCodexComputerSignInChosen,
    pegolottiCodexAccountId: settings.pegolottiCodexAccountId
  }
  const next = {
    pegolottiCodexComputerSignInChosen: accountId === null || undefined,
    pegolottiCodexAccountId: accountId ?? undefined
  }
  if (
    Boolean(prior.pegolottiCodexComputerSignInChosen) ===
      Boolean(next.pegolottiCodexComputerSignInChosen) &&
    prior.pegolottiCodexAccountId === next.pegolottiCodexAccountId
  ) {
    return undefined
  }
  store.updateSettings(next, { notifyListeners: true })
  return () => store.updateSettings(prior, { notifyListeners: true })
}
