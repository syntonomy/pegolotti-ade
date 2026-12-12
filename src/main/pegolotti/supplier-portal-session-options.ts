import type { SupplierCheckoutTarget } from './supplier-checkout-browser'
import type { SupplierStoredCredential } from './supplier-credential-vault'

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
}
