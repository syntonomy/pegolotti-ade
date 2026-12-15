import { pegolottiConfiguredCodexAccountId } from '../../shared/pegolotti-codex-account-choice'
import { normalizeCodexRuntimeSelection } from '../codex-accounts/account-management/runtime-selection'
import { mainProcessState as state } from './main-process-state'

let pinBeforeLaunch: (() => Promise<boolean>) | null = null

/** The active Pegolotti profile's account pin, run before each Codex chat launch. */
export function setPegolottiCodexLaunchPin(pin: (() => Promise<boolean>) | null): void {
  pinBeforeLaunch = pin
}

export class PegolottiCodexPersonalSignInRefusedError extends Error {
  constructor() {
    super(
      "Pegolotti's Codex chats run on the profile's saved ChatGPT account, not this computer's own sign-in."
    )
    this.name = 'PegolottiCodexPersonalSignInRefusedError'
  }
}

/** Prepares a Codex chat launch on the profile's saved account. A Pegolotti profile with one never
 *  falls back to this computer's own sign-in (~/.codex) unless the owner chose it: it refuses. */
export async function preparePegolottiCodexChatLaunch(
  prepare: () => Promise<string | null>
): Promise<string | null> {
  await pinBeforeLaunch?.().catch((error: unknown) => {
    console.warn('[pegolotti] Compte IA du profil non vérifié avant lancement.', error)
  })
  const home = await prepare()
  const store = state.store
  if (!store?.isPegolottiDesktopProfile?.()) {
    return home
  }
  const settings = store.getSettings()
  if (
    normalizeCodexRuntimeSelection(settings).host === null &&
    pegolottiConfiguredCodexAccountId(settings, null) !== null
  ) {
    throw new PegolottiCodexPersonalSignInRefusedError()
  }
  return home
}
