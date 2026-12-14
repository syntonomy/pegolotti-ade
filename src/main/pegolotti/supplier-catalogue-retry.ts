import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { SupplierCommerce } from './supplier-commerce'
import type { SupplierAdapter } from './supplier-adapter'
import type { PegolottiCatalogueState } from '../../shared/pegolotti-catalogue'
import { supplierDocumentRecoveryWait } from './supplier-document-retry'

const interruptedResumeDelayMs = 60_000
const maxInterruptedResumes = 5

export function supplierCatalogueRetryAt(
  state: Pick<PegolottiCatalogueState, 'status' | 'failureReason' | 'updatedAt' | 'retryAt'> & {
    interruptedResumes?: number
  }
): string | null {
  if (state.status === 'paused' && state.failureReason === 'interrupted') {
    const interruptedAt = Date.parse(state.updatedAt ?? '')
    const resumes = state.interruptedResumes ?? 0
    // A reading that keeps dying without progress waits longer each time, then waits for its owner.
    return Number.isFinite(interruptedAt) && resumes < maxInterruptedResumes
      ? new Date(interruptedAt + interruptedResumeDelayMs * 4 ** resumes).toISOString()
      : null
  }
  if (
    state.status !== 'failed' ||
    !['temporary-unavailable', 'rate-limited'].includes(state.failureReason ?? '')
  ) {
    return null
  }
  const failedAt = Date.parse(state.updatedAt ?? '')
  if (!Number.isFinite(failedAt)) {
    return null
  }
  const wait = supplierDocumentRecoveryWait(
    { code: 'temporary-unavailable', retryAt: state.retryAt },
    failedAt
  )
  return wait?.kind === 'until' ? wait.retryAt : null
}

export async function retrySupplierCatalogueImport(
  commerce: Pick<SupplierCommerce, 'catalogueImportActivity' | 'isBusy' | 'beginImport'>,
  supplierId: PegolottiLiveSupplierId,
  adapter: (id: PegolottiLiveSupplierId) => SupplierAdapter,
  boundAccount?: (id: PegolottiLiveSupplierId) => string | undefined | Promise<string | undefined>,
  collectionRunning?: (id: PegolottiLiveSupplierId) => boolean,
  isActive: () => boolean = () => true
): Promise<void> {
  const supplier = adapter(supplierId)
  const progress = await commerce.catalogueImportActivity(supplierId)
  const retryAt = supplierCatalogueRetryAt(progress)
  const accountKey = await boundAccount?.(supplierId)
  if (
    isActive() &&
    retryAt &&
    Date.parse(retryAt) <= Date.now() &&
    progress.runId &&
    accountKey &&
    !commerce.isBusy(supplierId) &&
    !collectionRunning?.(supplierId) &&
    supplier.catalogue &&
    supplier.verifyAccount &&
    adapter(supplierId) === supplier &&
    !supplier.connectorArchived
  ) {
    await commerce.beginImport(supplierId, undefined, {
      resume: { scanId: progress.runId, accountKey }
    })
  }
}
