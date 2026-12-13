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

// Asked once per profile; a decline is kept so the question does not come back.
export type PegolottiSupplierCredentialConsent =
  | { version: 1; grantedAt: string }
  | { version: 1; declinedAt: string }

export type PegolottiSupplierCredentialConsentState = {
  vault: PegolottiSupplierCredentialVault
  consent: 'granted' | 'declined' | null
}

// A sign-in typed in a portal window, offered once for storage; the password stays in the main process.
export type PegolottiSupplierCredentialOffer = {
  captureId: string
  supplierName: string
  identifier: string
}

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
  consent(): Promise<PegolottiSupplierCredentialConsentState>
  setConsent(granted: boolean): Promise<PegolottiSupplierCredentialConsentState>
  offer(): Promise<PegolottiSupplierCredentialOffer | null>
  /** `null` dismisses the question until the next launch without answering it. */
  answerOffer(input: { captureId: string; grant: boolean | null }): Promise<void>
  onChange(callback: () => void): () => void
}
