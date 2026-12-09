export type SupplierPortalSessionOptions = {
  passive?: true
  readDeadline?: number
  onReadRequest?: (path: string, operation: 'http' | 'rendered') => void
}
