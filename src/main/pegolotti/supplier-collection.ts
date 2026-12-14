import { randomUUID } from 'node:crypto'
import {
  isPegolottiLiveSupplierId,
  isPegolottiConnectorId,
  type PegolottiSupplierId,
  type PegolottiSupplierRun
} from '../../shared/pegolotti'
import type { SupplierAdapter, SupplierDocumentOperation } from './supplier-adapter'
import type { SupplierConnections } from './supplier-connection'
import type { SupplierStorage } from './database-worker/supplier-storage-client'
import type { PegolottiLogReporter } from './pegolotti-logs'
import { isPegolottiLogSuccess, type PegolottiLogOperation } from '../../shared/pegolotti-logs'
import {
  SupplierPortalHttpError,
  SupplierPortalPacingPause,
  supplierFailureLog,
  type SupplierFailureDiagnostic
} from './supplier-failure-log'
import {
  supplierDocumentRecoveryWait,
  type SupplierDocumentRecoveryWait
} from './supplier-document-retry'
import { createSupplierPortalPass, withStoredSupplierPortalWait } from './supplier-portal-pass'

export async function collectSupplierRun({
  supplier,
  storage,
  connections,
  trigger,
  verifiedAccount,
  firstOnly = false,
  startup = false,
  documentOperation,
  documentRecovery = false,
  runId = randomUUID(),
  nextRun,
  queueInvoiceAnalysis,
  refreshCatalogue,
  onSupplierChange,
  report
}: {
  supplier: SupplierAdapter
  storage: SupplierStorage
  connections: SupplierConnections
  trigger: PegolottiSupplierRun['trigger']
  verifiedAccount?: string
  firstOnly?: boolean
  startup?: boolean
  documentOperation?: SupplierDocumentOperation
  documentRecovery?: boolean
  runId?: string
  nextRun: () => string
  queueInvoiceAnalysis: (id: PegolottiSupplierId) => void
  refreshCatalogue?: (
    supplier: SupplierAdapter,
    accountKey: string,
    runId: string
  ) => void | Promise<void>
  onSupplierChange?: (id: PegolottiSupplierId) => void
  report?: PegolottiLogReporter
}): Promise<void> {
  const { id } = supplier
  const collect = documentOperation ? supplier.collectDocuments : supplier.collect
  if (!collect) {
    throw new Error('Ce fournisseur utilise l’import manuel des factures.')
  }
  const startedAt = new Date().toISOString()
  const revision = await storage.beginRun(
    id,
    runId,
    trigger,
    firstOnly,
    documentRecovery ? documentOperation : undefined,
    Boolean(documentOperation),
    startup
  )
  if (revision === null) {
    return
  }
  onSupplierChange?.(id)
  // Document recovery keeps its own schedule; other passes resume after a pause or an app close.
  const pass = createSupplierPortalPass()
  const marksPass = !documentRecovery && isPegolottiLiveSupplierId(id)
  // The pass's own resume marker already holds a paused read: only the portal's stated wait seeds it.
  const waits = isPegolottiLiveSupplierId(id)
    ? storage.invoiceDownloads.portalWaits(id, false)
    : undefined
  const runPass = <T>(work: () => Promise<T>) =>
    pass.run(() => withStoredSupplierPortalWait(waits, work))
  let passOpen = false
  // A portal wait met before the pass, by the account check, still keeps the marker.
  let portalPause: string | null = null
  const endPass = async () => {
    // A pass the session closed under keeps its marker, so it resumes like one cut short by an app close.
    if (passOpen && !pass.interrupted()) {
      passOpen = false
      await storage.invoiceDownloads.endPass(id, pass.resumeAt() ?? portalPause)
    }
  }
  let allowScheduledRetry = Boolean(documentOperation) || !supplier.verifyAccount
  const recovery: { wait: SupplierDocumentRecoveryWait | null; accessDenied: boolean } = {
    wait: null,
    accessDenied: false
  }
  const holdRecovery = (diagnostic: SupplierFailureDiagnostic) => {
    if (!documentRecovery) {
      return
    }
    const wait = supplierDocumentRecoveryWait(diagnostic)
    if (
      wait &&
      (wait.kind === 'login' ||
        recovery.wait === null ||
        (recovery.wait.kind === 'until' && wait.retryAt > recovery.wait.retryAt))
    ) {
      recovery.wait = wait
      recovery.accessDenied = diagnostic.code === 'portal-access-denied'
    }
  }
  const reportedReadErrors = new Set<unknown>()
  const failedReads = new Set<PegolottiLogOperation>()
  const reportReadFailure = (
    operation: SupplierDocumentOperation | 'catalogue',
    error: unknown
  ) => {
    const diagnostic = supplierFailureLog(error)
    if (operation === documentOperation) {
      holdRecovery(diagnostic)
    }
    report?.({ ...diagnostic, operation, supplierId: id, runId })
    reportedReadErrors.add(error)
    failedReads.add(operation)
  }
  try {
    if (marksPass) {
      const portalWait = await storage.invoiceDownloads.beginPass(
        id,
        documentOperation ?? 'collection'
      )
      // The portal's wait from an earlier pass still runs: its marker resumes the paused read.
      if (portalWait) {
        throw new SupplierPortalPacingPause(portalWait)
      }
      passOpen = true
    }
    const accountKey = documentOperation
      ? await connections.verifyAttachedAccount(supplier)
      : (verifiedAccount ?? (supplier.verifyAccount ? await connections.verify(supplier) : null))
    allowScheduledRetry = true
    const reportDownload: PegolottiLogReporter = (event) => {
      if (isPegolottiLogSuccess(event)) {
        report?.(event)
        return
      }
      report?.({ ...event, runId })
    }
    const collected = await runPass(async () =>
      collect(revision, {
        accountKey,
        documentOperation,
        catalogueSources:
          !documentOperation && accountKey && isPegolottiLiveSupplierId(id)
            ? storage.catalogueProducts.sourceStatus(id, accountKey)
            : undefined,
        ...(await storage.collectionReferences(supplier)),
        reportCatalogueFailure: (error) => reportReadFailure('catalogue', error),
        reportReadFailure,
        deferredInvoiceFiles: isPegolottiConnectorId(id)
          ? await storage.invoiceDownloads.deferredFiles(id)
          : undefined,
        downloadInvoice: async (request, documentId) => {
          try {
            const response = await storage.invoiceDownloads.download(
              id,
              request,
              reportDownload,
              documentId
            )
            if (!response.ok) {
              holdRecovery(
                supplierFailureLog(
                  new SupplierPortalHttpError(
                    'Le téléchargement du PDF est indisponible.',
                    response.status,
                    response.headers.get('retry-after')
                  )
                )
              )
            }
            return response
          } catch (error) {
            holdRecovery(supplierFailureLog(error))
            throw error
          }
        }
      })
    )
    const resumeAt = pass.resumeAt()
    // A paused pass stays partial so its marker resumes it.
    const collection =
      resumeAt && !collected.notice
        ? { ...collected, notice: 'La lecture du portail reprendra après la pause demandée.' }
        : collected
    if (recovery.wait?.kind === 'login') {
      connections.set(
        id,
        recovery.accessDenied ? 'failed' : 'needs_login',
        'La lecture des documents reste en attente d’une connexion autorisée.'
      )
    }
    await storage.completeRun(
      id,
      runId,
      revision,
      { prices: [], ...collection },
      nextRun(),
      documentRecovery ? recovery : undefined,
      accountKey
    )
    // The catalogue refresh that follows resumes through its own cursor.
    await endPass()
    const read: PegolottiLogOperation[] = documentOperation
      ? [documentOperation]
      : [
          ...(collection.notice ? [] : (['collection'] as const)),
          ...(collection.orders ? (['orders'] as const) : []),
          ...(collection.invoices.length ? (['invoice-list'] as const) : [])
        ]
    const succeeded = read.filter((operation) => !failedReads.has(operation))
    report?.({ succeeded, supplierId: id, startedAt })
    if (collection.notice) {
      report?.({ code: 'partial-coverage', operation: 'collection', supplierId: id, runId })
    }
    if (documentOperation !== 'orders') {
      queueInvoiceAnalysis(id)
    }
    if (!documentOperation && !firstOnly && accountKey && !resumeAt) {
      try {
        await refreshCatalogue?.(supplier, accountKey, runId)
      } catch (error) {
        reportReadFailure('catalogue', error)
      }
    }
  } catch (error) {
    portalPause = error instanceof SupplierPortalPacingPause ? error.retryAt : null
    const message = error instanceof Error ? error.message : 'Synchronisation impossible.'
    const diagnostic = supplierFailureLog(error)
    const needsLogin = diagnostic.code === 'login-required'
    holdRecovery(diagnostic)
    if (!reportedReadErrors.has(error)) {
      report?.({
        ...diagnostic,
        operation: documentOperation ?? 'collection',
        supplierId: id,
        runId
      })
    }
    if (needsLogin) {
      connections.set(id, 'needs_login', message)
    } else if (documentRecovery && diagnostic.code === 'portal-access-denied') {
      connections.set(id, 'failed', message)
    }
    await storage.failRun(
      id,
      runId,
      needsLogin ? 'needs_login' : 'failed',
      message,
      allowScheduledRetry && !needsLogin
        ? [nextRun(), diagnostic.retryAt ?? '', pass.resumeAt() ?? ''].sort().at(-1)!
        : null,
      documentRecovery ? recovery : undefined
    )
  } finally {
    await endPass()
  }
}
