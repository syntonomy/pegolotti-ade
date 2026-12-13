import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiSupplierCredentialConsentState,
  PegolottiSupplierCredentialStatus
} from '../../shared/pegolotti-supplier-credentials'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import type { SupplierReconnection } from '../pegolotti/supplier-connection'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiActiveProfile, requirePegolottiMainWindow } from './pegolotti-main-window'
import {
  hasPegolottiSupplierCredentialConsent,
  notifyPegolottiSupplierCredentialsChanged,
  pegolottiSupplierCredentialConsent,
  pegolottiSupplierCredentialOffers,
  setPegolottiSupplierCredentialConsent,
  supplierCredentialVaultForProfile
} from './pegolotti-supplier-credential-consent'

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
const answerInput = z.strictObject({ captureId: z.uuid(), grant: z.boolean().nullable() })

// Consent and offers belong to the profile, so they need no supplier lease.
function profileScope(event: IpcMainInvokeEvent) {
  requirePegolottiMainWindow(event)
  const profileId = requirePegolottiActiveProfile()
  const { store, activeOrcaProfile } = state
  if (!store?.isPegolottiDesktopProfile()) {
    throw new Error('pegolotti_supplier_credentials_unavailable')
  }
  const assertCurrent = () => {
    requirePegolottiMainWindow(event)
    if (
      requirePegolottiActiveProfile() !== profileId ||
      state.store !== store ||
      state.activeOrcaProfile !== activeOrcaProfile
    ) {
      throw new Error('pegolotti_supplier_credentials_profile_changed')
    }
  }
  return { profileId, store, assertCurrent }
}

function consentState(
  scope: ReturnType<typeof profileScope>
): PegolottiSupplierCredentialConsentState {
  return {
    vault: supplierCredentialVaultForProfile(scope.profileId).availability(),
    consent: pegolottiSupplierCredentialConsent(scope.store)
  }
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
    profileId,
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
      await setPegolottiSupplierCredentialConsent(scope.store, scope.profileId, true)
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
    const scope = profileScope(event)
    await setPegolottiSupplierCredentialConsent(scope.store, scope.profileId, false)
  })
  ipcMain.handle('pegolotti:supplierCredentials:consent', (event) =>
    consentState(profileScope(event))
  )
  ipcMain.handle('pegolotti:supplierCredentials:setConsent', async (event, granted: unknown) => {
    if (typeof granted !== 'boolean') {
      throw new Error('pegolotti_supplier_credentials_invalid')
    }
    const scope = profileScope(event)
    await setPegolottiSupplierCredentialConsent(scope.store, scope.profileId, granted)
    scope.assertCurrent()
    return consentState(scope)
  })
  ipcMain.handle('pegolotti:supplierCredentials:offer', (event) =>
    pegolottiSupplierCredentialOffers.first(profileScope(event).profileId)
  )
  // The renderer only answers; the password it never saw stays in the main process.
  ipcMain.handle('pegolotti:supplierCredentials:answerOffer', async (event, raw: unknown) => {
    const input = answerInput.safeParse(raw)
    if (!input.success) {
      throw new Error('pegolotti_supplier_credentials_invalid')
    }
    const scope = profileScope(event)
    if (!pegolottiSupplierCredentialOffers.has(scope.profileId, input.data.captureId)) {
      notifyPegolottiSupplierCredentialsChanged(scope.profileId)
      return
    }
    if (input.data.grant === null) {
      pegolottiSupplierCredentialOffers.dismiss(scope.profileId)
      notifyPegolottiSupplierCredentialsChanged(scope.profileId)
      return
    }
    await setPegolottiSupplierCredentialConsent(scope.store, scope.profileId, input.data.grant)
  })
}
