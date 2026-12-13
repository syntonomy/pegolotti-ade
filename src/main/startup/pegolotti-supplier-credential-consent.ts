import { join } from 'node:path'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { getSecretStore } from '../../shared/secure-storage/secret-store'
import { assessSecretProtection } from '../host/electron-secret-store'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import { SupplierCredentialVault } from '../pegolotti/supplier-credential-vault'
import {
  createSupplierCredentialOffers,
  readSupplierCredentialConsent,
  rememberSupplierSignIn,
  type SupplierCredentialConsentAnswer
} from '../pegolotti/supplier-credential-remembering'
import type { CapturedSupplierSignIn } from '../pegolotti/supplier-login-credential-capture'
import type { Store } from '../persistence/loading-store/store'
import { mainProcessState as state } from './main-process-state'

let cachedVault: { profileId: string; vault: SupplierCredentialVault } | undefined

// One instance per profile so its writes stay serialized; kept outside the pegolotti-ade/ agent workspace.
export function supplierCredentialVaultForProfile(profileId: string): SupplierCredentialVault {
  if (cachedVault?.profileId !== profileId) {
    cachedVault = {
      profileId,
      vault: new SupplierCredentialVault(
        profileId,
        join(getOrcaProfileDirectory(profileId), 'pegolotti-credentials'),
        getSecretStore(),
        () => assessSecretProtection().level
      )
    }
  }
  return cachedVault.vault
}

export function pegolottiSupplierCredentialConsent(store: Store): SupplierCredentialConsentAnswer {
  return readSupplierCredentialConsent(store.getSettings().pegolottiSupplierCredentialConsent)
}

export function hasPegolottiSupplierCredentialConsent(store: Store): boolean {
  return pegolottiSupplierCredentialConsent(store) === 'granted'
}

export const pegolottiSupplierCredentialOffers = createSupplierCredentialOffers()

export function notifyPegolottiSupplierCredentialsChanged(profileId: string): void {
  const window = state.mainWindow
  if (!window || window.isDestroyed() || state.activeOrcaProfile?.profile.id !== profileId) {
    return
  }
  try {
    window.webContents.send('pegolotti:supplierCredentials:changed')
  } catch {
    // The renderer reads the current offer again when it mounts.
  }
}

/** Writes the profile's single answer; a decline also forgets every saved and pending sign-in. */
export async function setPegolottiSupplierCredentialConsent(
  store: Store,
  profileId: string,
  granted: boolean
): Promise<void> {
  const at = new Date().toISOString()
  store.updateSettings(
    {
      pegolottiSupplierCredentialConsent: granted
        ? { version: 1, grantedAt: at }
        : { version: 1, declinedAt: at }
    },
    { notifyListeners: true }
  )
  await store.flushPendingOrThrowAsync()
  if (!granted) {
    pegolottiSupplierCredentialOffers.clear()
    // The vault belongs to this profile's directory, so it is cleared even if the profile changed meanwhile.
    await supplierCredentialVaultForProfile(profileId).forgetAll()
  }
  // Every path that grants consent keeps the sign-ins verified while the question was pending.
  for (const offer of granted ? pegolottiSupplierCredentialOffers.takeAll(profileId) : []) {
    await rememberPegolottiSupplierSignIn(
      profileId,
      { id: offer.supplierId, origin: offer.origin, name: offer.supplierName },
      offer.signIn
    )
  }
  notifyPegolottiSupplierCredentialsChanged(profileId)
}

/** Remembers a sign-in the owner just verified in a portal window of the active desktop profile. */
export function rememberPegolottiSupplierSignIn(
  profileId: string,
  supplier: { id: PegolottiLiveSupplierId; origin: string; name: string },
  signIn: CapturedSupplierSignIn,
  isCurrent: () => boolean = () => true
) {
  const { store, activeOrcaProfile } = state
  const current = () =>
    Boolean(store?.isPegolottiDesktopProfile()) &&
    state.store === store &&
    state.activeOrcaProfile === activeOrcaProfile &&
    activeOrcaProfile?.profile.id === profileId &&
    isCurrent()
  const target = { supplierId: supplier.id, origin: supplier.origin, signIn }
  return rememberSupplierSignIn(target, {
    vault: supplierCredentialVaultForProfile(profileId),
    consent: () => (store ? pegolottiSupplierCredentialConsent(store) : 'declined'),
    isCurrent: current,
    offer: () => {
      pegolottiSupplierCredentialOffers.add({ ...target, profileId, supplierName: supplier.name })
      notifyPegolottiSupplierCredentialsChanged(profileId)
    }
  }).then((result) => {
    if (result === 'saved') {
      notifyPegolottiSupplierCredentialsChanged(profileId)
    }
    return result
  })
}
