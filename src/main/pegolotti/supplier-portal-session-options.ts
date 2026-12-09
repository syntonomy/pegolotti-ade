import type { SupplierCheckoutTarget } from './supplier-checkout-browser'

export type SupplierPortalSessionOptions = {
  passive?: true
  readDeadline?: number
  onReadRequest?: (path: string, operation: 'http' | 'rendered') => void
  checkoutProbe?: (
    target: SupplierCheckoutTarget,
    read: (url: URL) => Promise<Response>
  ) => Promise<'checkout' | 'cart'>
}
