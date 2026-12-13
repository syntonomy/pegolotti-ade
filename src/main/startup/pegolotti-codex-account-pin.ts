import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import {
  pegolottiCodexAccountOrder,
  pegolottiConfiguredCodexAccountId
} from '../../shared/pegolotti-ai-account-plan'
import { normalizeCodexRuntimeSelection } from '../codex-accounts/account-management/runtime-selection'
import type { Store } from '../persistence/loading-store/store'
import type { PegolottiAiAccountAuthorization } from './pegolotti-ai-account-fallback'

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
  /** Extends the plan's sharing permission to the account's destination, as the fallback does. */
  authorize: () => Promise<PegolottiAiAccountAuthorization>
  /** Forgets an earlier pick of this computer's sign-in once a saved account runs instead. */
  forgetComputerSignInChoice: () => void
  log: (message: string, fields: Record<string, unknown>) => void
}

/** Brings Pegolotti's agents back to the profile's saved account when the selection fell to this
 *  computer's own sign-in (~/.codex) without the owner choosing it. Returns whether it selected. */
export function createPegolottiCodexAccountPin(ports: PegolottiCodexAccountPinPorts) {
  // An account whose home refuses selection is retried only once its record changes.
  const refused = new Set<string>()
  // A pinned plan account whose destination permission could not be resolved yet.
  let unauthorized: string | null = null
  let running: Promise<boolean> | null = null

  const authorize = async (accountId: string): Promise<void> => {
    const authorization = await ports.authorize().catch(() => 'unavailable' as const)
    unauthorized = authorization === 'unavailable' ? accountId : null
    if (authorization !== 'allowed') {
      // The sharing guard holds the agents until the owner allows this destination.
      ports.log('[pegolotti] Compte IA du profil non couvert par l’autorisation.', {
        accountId,
        authorization
      })
    }
  }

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
      if (host === unauthorized) {
        await authorize(host)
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
    ports.log('[pegolotti] Agents ramenés sur le compte IA du profil.', { selected })
    const plan = after?.pegolottiAiAccountPlan
    // Only an account the owner put in the plan inherits its permission; others wait for the owner.
    if (selected && plan && pegolottiCodexAccountOrder(plan).includes(account.id)) {
      await authorize(account.id)
    }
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
  const prior = settings.pegolottiCodexComputerSignInChosen
  const chosen = accountId === null
  if (Boolean(prior) === chosen) {
    return undefined
  }
  const write = (value: boolean | undefined): void => {
    store.updateSettings({ pegolottiCodexComputerSignInChosen: value }, { notifyListeners: true })
  }
  write(chosen || undefined)
  return () => write(prior)
}
