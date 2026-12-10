import type Database from '../sqlite/sync-database'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { SupplierCommerce } from './supplier-commerce'
import type { SupplierAdapter } from './supplier-adapter'
import type { PegolottiCatalogueState } from '../../shared/pegolotti-catalogue'
import { supplierDocumentRecoveryWait } from './supplier-document-retry'

export type SupplierCatalogueResume = { scanId: string; accountKey: string }

export function supplierCatalogueRetryAt(
  state: Pick<PegolottiCatalogueState, 'status' | 'failureReason' | 'updatedAt' | 'retryAt'>
): string | null {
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
    await commerce.beginImport(supplierId, undefined, { scanId: progress.runId, accountKey })
  }
}

export function assertSupplierCatalogueResume(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  sourceVersion: number,
  resume?: SupplierCatalogueResume
): void {
  if (
    resume &&
    !db
      .prepare(`SELECT 1 FROM supplierCatalogueImports imported
        JOIN supplierAccounts account ON account.supplierId = imported.supplierId
        WHERE imported.supplierId = ? AND imported.scanId = ? AND imported.sourceVersion = ?
          AND imported.status = 'failed' AND imported.failureReason IN ('temporary-unavailable', 'rate-limited')
          AND account.accountKey = ?`)
      .get(supplierId, resume.scanId, sourceVersion, resume.accountKey)
  ) {
    throw new Error('Le compte, le connecteur ou le relevé à reprendre a changé.')
  }
}
