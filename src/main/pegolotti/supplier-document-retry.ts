import type { SupplierFailureDiagnostic } from './supplier-failure-log'
import type { SupplierDocumentRecoveryWait } from './supplier-document-recovery-state'

export function supplierDocumentRecoveryWait(
  { code, retryAt }: SupplierFailureDiagnostic,
  now = Date.now()
): SupplierDocumentRecoveryWait | null {
  if (code === 'login-required' || code === 'portal-access-denied') {
    return { kind: 'login' }
  }
  if (
    code === 'temporary-unavailable' ||
    code === 'pagination-inconsistent' ||
    code === 'download-deferred'
  ) {
    return {
      kind: 'until',
      retryAt:
        retryAt && Date.parse(retryAt) > now ? retryAt : new Date(now + 5 * 60_000).toISOString()
    }
  }
  return null
}

export type { SupplierDocumentRecoveryWait } from './supplier-document-recovery-state'
