import type { PegolottiLiveSupplierId } from './pegolotti'

export type PegolottiSupplierCredentialVault = 'available' | 'unavailable' | 'obfuscated-only'

// The only credential shape the renderer sees: it never carries the password.
export type PegolottiSupplierCredentialStatus = {
  vault: PegolottiSupplierCredentialVault
  consent: boolean
  saved: boolean
  identifier: string | null
  savedAt: string | null
  // The portal refused the saved password, so Pegolotti no longer submits it.
  refused: boolean
}

export type PegolottiSupplierCredentialConsent = { version: 1; grantedAt: string }

export type PegolottiSupplierCredentialSave = {
  supplierId: PegolottiLiveSupplierId
  identifier: string
  password: string
  grantConsent: boolean
}

export type PegolottiSupplierCredentialsApi = {
  status(supplierId: PegolottiLiveSupplierId): Promise<PegolottiSupplierCredentialStatus>
  save(input: PegolottiSupplierCredentialSave): Promise<PegolottiSupplierCredentialStatus>
  forget(supplierId: PegolottiLiveSupplierId): Promise<PegolottiSupplierCredentialStatus>
  withdrawConsent(): Promise<void>
}
