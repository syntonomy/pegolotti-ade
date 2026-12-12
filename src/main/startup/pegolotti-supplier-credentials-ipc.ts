import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { z } from 'zod'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiSupplierCredentialStatus } from '../../shared/pegolotti-supplier-credentials'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import { getSecretStore } from '../../shared/secure-storage/secret-store'
import { assessSecretProtection } from '../host/electron-secret-store'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import { SupplierCredentialVault } from '../pegolotti/supplier-credential-vault'
import type { SupplierReconnection } from '../pegolotti/supplier-connection'
import type { Store } from '../persistence/loading-store/store'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiActiveProfile, requirePegolottiMainWindow } from './pegolotti-main-window'

type ReadCredentialLease = (profileId: string) =>
  | {
      portalOrigin: (id: PegolottiLiveSupplierId) => string | null
      service: { supplierReconnection: SupplierReconnection }
    }
  | undefined

const saveInput = z.strictObject({
  supplierId: pegolottiLiveSupplierIdSchema,
  identifier: z.string().trim().min(1).max(320),
  password: z.string().min(1).max(1024),
  grantConsent: z.boolean()
})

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

export function hasPegolottiSupplierCredentialConsent(store: Store): boolean {
  const consent = store.getSettings().pegolottiSupplierCredentialConsent
  return consent?.version === 1 && Number.isFinite(Date.parse(consent.grantedAt))
}

function credentialScope(event: IpcMainInvokeEvent, readLease: ReadCredentialLease) {
  requirePegolottiMainWindow(event)
  const profileId = requirePegolottiActiveProfile()
  const { store, activeOrcaProfile } = state
  const lease = readLease(profileId)
  const assertCurrent = () => {
    requirePegolottiMainWindow(event)
    if (
      requirePegolottiActiveProfile() !== profileId ||
      state.store !== store ||
      state.activeOrcaProfile !== activeOrcaProfile ||
      readLease(profileId) !== lease
    ) {
      throw new Error('pegolotti_supplier_credentials_profile_changed')
    }
  }
  if (!store?.isPegolottiDesktopProfile() || !lease) {
    throw new Error('pegolotti_supplier_credentials_unavailable')
  }
  return {
    store,
    portalOrigin: lease.portalOrigin,
    reconnection: lease.service.supplierReconnection,
    vault: supplierCredentialVaultForProfile(profileId),
    assertCurrent
  }
}

function liveSupplierOrigin(
  portalOrigin: (id: PegolottiLiveSupplierId) => string | null,
  raw: unknown
) {
  const supplierId = pegolottiLiveSupplierIdSchema.safeParse(raw)
  const origin = supplierId.success ? portalOrigin(supplierId.data) : null
  if (!supplierId.success || !origin || !origin.startsWith('https://')) {
    throw new Error('pegolotti_supplier_credentials_supplier_unavailable')
  }
  return { supplierId: supplierId.data, origin }
}

async function readStatus(
  scope: ReturnType<typeof credentialScope>,
  supplierId: PegolottiLiveSupplierId,
  origin: string
): Promise<PegolottiSupplierCredentialStatus> {
  const saved = await scope.vault.status(supplierId, origin)
  scope.assertCurrent()
  return {
    vault: scope.vault.availability(),
    consent: hasPegolottiSupplierCredentialConsent(scope.store),
    ...saved
  }
}

export function registerPegolottiSupplierCredentialsIpc(readLease: ReadCredentialLease): void {
  ipcMain.handle('pegolotti:supplierCredentials:status', (event, raw: unknown) => {
    const scope = credentialScope(event, readLease)
    const { supplierId, origin } = liveSupplierOrigin(scope.portalOrigin, raw)
    return readStatus(scope, supplierId, origin)
  })
  ipcMain.handle('pegolotti:supplierCredentials:save', async (event, raw: unknown) => {
    const scope = credentialScope(event, readLease)
    const input = saveInput.safeParse(raw)
    if (!input.success) {
      throw new Error('pegolotti_supplier_credentials_invalid')
    }
    const { supplierId, origin } = liveSupplierOrigin(scope.portalOrigin, input.data.supplierId)
    const consented = hasPegolottiSupplierCredentialConsent(scope.store)
    if (!consented && !input.data.grantConsent) {
      throw new Error('pegolotti_supplier_credentials_consent_required')
    }
    if (scope.vault.availability() !== 'available') {
      throw new Error('pegolotti_supplier_credentials_vault_unavailable')
    }
    if (!consented) {
      scope.store.updateSettings(
        { pegolottiSupplierCredentialConsent: { version: 1, grantedAt: new Date().toISOString() } },
        { notifyListeners: true }
      )
      await scope.store.flushPendingOrThrowAsync()
      scope.assertCurrent()
    }
    try {
      await scope.vault.save({
        supplierId,
        origin,
        identifier: input.data.identifier,
        password: input.data.password
      })
    } catch {
      throw new Error('pegolotti_supplier_credentials_save_failed')
    }
    scope.assertCurrent()
    scope.reconnection.allowAutomaticSignIn(supplierId)
    return readStatus(scope, supplierId, origin)
  })
  ipcMain.handle('pegolotti:supplierCredentials:forget', async (event, raw: unknown) => {
    const scope = credentialScope(event, readLease)
    const { supplierId, origin } = liveSupplierOrigin(scope.portalOrigin, raw)
    await scope.vault.forget(supplierId)
    return readStatus(scope, supplierId, origin)
  })
  ipcMain.handle('pegolotti:supplierCredentials:withdrawConsent', async (event) => {
    const scope = credentialScope(event, readLease)
    scope.store.updateSettings(
      { pegolottiSupplierCredentialConsent: undefined },
      { notifyListeners: true }
    )
    await scope.store.flushPendingOrThrowAsync()
    // The vault belongs to this profile's directory, so it is cleared even if the profile changed meanwhile.
    await scope.vault.forgetAll()
  })
}
