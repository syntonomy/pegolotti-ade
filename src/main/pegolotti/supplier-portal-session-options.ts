import type { SupplierCheckoutTarget } from './supplier-checkout-browser'
import type { SupplierStoredCredential } from './supplier-credential-vault'
import type { CapturedSupplierSignIn } from './supplier-login-credential-capture'
import type { SessionCookieRestoreOutcome } from '../browser/cookies/session-restore/browser-session-cookie-restore'

export type SupplierSignInRemembering = (signIn: CapturedSupplierSignIn) => Promise<unknown>

export type SupplierPortalSessionOptions = {
  passive?: true
  readDeadline?: number
  onReadRequest?: (path: string, operation: 'http' | 'rendered') => void
  checkoutProbe?: (
    target: SupplierCheckoutTarget,
    read: (url: URL) => Promise<Response>
  ) => Promise<'checkout' | 'cart'>
  // Live connectors only: read at sign-in time so a forgotten credential or withdrawn consent applies at once.
  storedCredential?: () => Promise<SupplierStoredCredential | null>
  // Receives the sign-in the owner typed in the portal window, only after it was verified; must not throw values.
  rememberSignIn?: SupplierSignInRemembering
  // Live connectors only: a saved session that could not be put back is worth a log entry.
  onCookieRestoreFailure?: (outcome: SessionCookieRestoreOutcome) => void
  // Read at each login-window request so the owner's per-supplier choice applies at once; default on.
  allowsLoginChallenges?: () => boolean
}
