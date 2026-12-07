export type SupplierPortalSessionOptions = {
  passive?: true
  onReadRequest?: (path: string, operation: 'http' | 'rendered') => void
}
