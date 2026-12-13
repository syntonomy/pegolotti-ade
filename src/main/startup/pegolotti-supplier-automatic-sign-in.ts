import {
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId,
  type PegolottiSupplierId
} from '../../shared/pegolotti'
import { allowsSupplierLoginChallenges } from '../../shared/pegolotti-supplier-login-challenges'
import { runtimeBotOwnerNotice } from '../bots/bot-could-not-finish'
import type { SupplierStoredCredential } from '../pegolotti/supplier-credential-vault'
import type { SupplierReconnection } from '../pegolotti/supplier-connection'
import type { PegolottiLogReporter } from '../pegolotti/pegolotti-logs'
import { mainProcessState as state } from './main-process-state'
import { publishPegolottiBlocking } from './pegolotti-blocking-publication'
import {
  hasPegolottiSupplierCredentialConsent,
  supplierCredentialVaultForProfile
} from './pegolotti-supplier-credentials-ipc'

/** Read at each attempt, so forgetting credentials or withdrawing consent applies at once. */
export function readPegolottiStoredSupplierCredential(
  profileId: string,
  profile: NonNullable<typeof state.activeOrcaProfile>
) {
  return async (
    supplierId: PegolottiLiveSupplierId,
    origin: string
  ): Promise<SupplierStoredCredential | null> => {
    const { store } = state
    if (
      state.activeOrcaProfile !== profile ||
      !store?.isPegolottiDesktopProfile() ||
      !hasPegolottiSupplierCredentialConsent(store)
    ) {
      return null
    }
    return supplierCredentialVaultForProfile(profileId).readForSignIn(supplierId, origin)
  }
}

/** What live connectors get from the profile: stored credentials, a log for lost sessions and login-window choices. */
export function pegolottiLiveConnectorHooks(
  profileId: string,
  profile: NonNullable<typeof state.activeOrcaProfile>,
  report: PegolottiLogReporter
) {
  return {
    storedCredential: readPegolottiStoredSupplierCredential(profileId, profile),
    onCookieRestoreFailure: (supplierId: PegolottiLiveSupplierId) =>
      report({ code: 'session-restore-failed', operation: 'connection', supplierId }),
    allowsLoginChallenges: (supplierId: PegolottiLiveSupplierId) =>
      state.activeOrcaProfile === profile &&
      allowsSupplierLoginChallenges(state.store?.getSettings(), supplierId)
  }
}

/** One owner notice per expired-session episode, cleared once the supplier is connected or gone. */
export function publishPegolottiSupplierReconnectNotice(
  profileId: string,
  id: PegolottiSupplierId,
  reconnection: SupplierReconnection | undefined,
  portalOrigin: (id: PegolottiLiveSupplierId) => string | null
): void {
  const { runtime } = state
  if (!runtime || state.activeOrcaProfile?.profile.id !== profileId) {
    return
  }
  const notice = reconnection?.reconnectNotice(id)
  const origin = notice && isPegolottiLiveSupplierId(id) ? portalOrigin(id) : null
  publishPegolottiBlocking(
    runtimeBotOwnerNotice(runtime).notify,
    `${profileId}:supplier-login:${id}`,
    notice && origin ? { kind: 'supplier-login', origin, since: notice.since } : null
  )
}
