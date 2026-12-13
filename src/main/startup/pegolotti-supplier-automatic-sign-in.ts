import {
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId,
  type PegolottiSupplierId
} from '../../shared/pegolotti'
import { allowsSupplierLoginChallenges } from '../../shared/pegolotti-supplier-login-challenges'
import { pegolottiConnectorIdForOrigin } from '../pegolotti/connector-activation-record'
import { runtimeBotOwnerNotice } from '../bots/bot-could-not-finish'
import type { SupplierStoredCredential } from '../pegolotti/supplier-credential-vault'
import type { CapturedSupplierSignIn } from '../pegolotti/supplier-login-credential-capture'
import type { SupplierReconnection } from '../pegolotti/supplier-connection'
import type { PegolottiLogReporter } from '../pegolotti/pegolotti-logs'
import { mainProcessState as state } from './main-process-state'
import { publishPegolottiBlocking } from './pegolotti-blocking-publication'
import {
  hasPegolottiSupplierCredentialConsent,
  rememberPegolottiSupplierSignIn,
  supplierCredentialVaultForProfile
} from './pegolotti-supplier-credential-consent'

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
    // Keyed like the connector itself, so the sign-in follows its origin and nothing else.
    rememberSignIn:
      ({ origin, name }: { origin: string; name: string }) =>
      (signIn: CapturedSupplierSignIn) =>
        rememberPegolottiSupplierSignIn(
          profileId,
          { id: pegolottiConnectorIdForOrigin(origin), origin, name },
          signIn,
          () => state.activeOrcaProfile === profile
        ),
    onCookieRestoreFailure: (supplierId: PegolottiLiveSupplierId) =>
      report({ code: 'session-restore-failed', operation: 'connection', supplierId }),
    allowsLoginChallenges: (supplierId: PegolottiLiveSupplierId) =>
      state.activeOrcaProfile === profile &&
      allowsSupplierLoginChallenges(state.store?.getSettings(), supplierId)
  }
}

/** The connector portal of an origin reads and remembers the same sign-in as the connector it creates. */
export function pegolottiConnectorPortalSignIn(
  profileId: string,
  origin: string,
  name: string,
  isCurrent: () => boolean
) {
  const profile = state.activeOrcaProfile
  if (profile?.profile.id !== profileId || !origin.startsWith('https://')) {
    return {}
  }
  const id = pegolottiConnectorIdForOrigin(origin)
  const current = () => state.activeOrcaProfile === profile && isCurrent()
  const read = readPegolottiStoredSupplierCredential(profileId, profile)
  return {
    storedCredential: async () => (current() ? read(id, origin) : null),
    rememberSignIn: (signIn: CapturedSupplierSignIn) =>
      rememberPegolottiSupplierSignIn(profileId, { id, origin, name }, signIn, current)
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
