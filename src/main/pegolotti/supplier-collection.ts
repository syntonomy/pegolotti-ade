import { randomUUID } from 'node:crypto'
import type { MetroBackfillInterval } from '../../shared/pegolotti-metro-invoice-backfill'
import {
  isPegolottiLiveSupplierId,
  isPegolottiConnectorId,
  type PegolottiSupplierId,
  type PegolottiSupplierRun
} from '../../shared/pegolotti'
import {
  SupplierLoginRequired,
  type SupplierAdapter,
  type SupplierCollection,
  type SupplierDocumentOperation
} from './supplier-adapter'
import type { SupplierConnections } from './supplier-connection'
import type { SupplierStorage } from './database-worker/supplier-storage-client'
import type { PegolottiLogReporter } from './pegolotti-logs'
import { isPegolottiLogSuccess, type PegolottiLogOperation } from '../../shared/pegolotti-logs'
import {
  SupplierPortalHttpError,
  supplierFailureLog,
  type SupplierFailureDiagnostic
} from './supplier-failure-log'
import {
  supplierDocumentRecoveryWait,
  type SupplierDocumentRecoveryWait
} from './supplier-document-retry'

export type SupplierInvoiceBackfillResult =
  | { kind: 'completed'; progress: NonNullable<SupplierCollection['invoiceBackfill']> }
  | { kind: 'failed'; failure: ReturnType<typeof supplierFailureLog> }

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
  invoiceBackfill,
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
  invoiceBackfill?: { jobId: string; intervalSeconds: MetroBackfillInterval }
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
}): Promise<SupplierInvoiceBackfillResult | void> {
  const { id } = supplier
  const collect = documentOperation ? supplier.collectDocuments : supplier.collect
  if (!collect) {
    throw new Error('Ce fournisseur utilise l’import manuel des factures.')
  }
  if (invoiceBackfill && (id !== 'metro' || documentOperation !== 'invoice-list')) {
    throw new Error('Le rattrapage accéléré est réservé aux factures METRO.')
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
    const accountKey = invoiceBackfill
      ? await storage.metroInvoiceBackfill.boundAccount()
      : documentOperation
        ? await connections.verifyAttachedAccount(supplier)
        : (verifiedAccount ?? (supplier.verifyAccount ? await connections.verify(supplier) : null))
    if (invoiceBackfill && !accountKey) {
      throw new SupplierLoginRequired('Connecte METRO depuis Fournisseurs.')
    }
    allowScheduledRetry = true
    const reportDownload: PegolottiLogReporter = (event) => {
      if (isPegolottiLogSuccess(event)) {
        report?.(event)
        return
      }
      if (event.code === 'download-deferred') {
        holdRecovery(event)
      }
      report?.({ ...event, runId })
    }
    const collection = await collect(revision, {
      accountKey,
      documentOperation,
      ...(invoiceBackfill && { invoiceBackfill: invoiceBackfill.jobId }),
      catalogueSources:
        !documentOperation && accountKey && isPegolottiLiveSupplierId(id)
          ? storage.catalogueProducts.sourceStatus(id, accountKey)
          : undefined,
      ...(await storage.collectionReferences(supplier)),
      reportCatalogueFailure: (error) => reportReadFailure('catalogue', error),
      reportReadFailure,
      deferredInvoiceFiles:
        id === 'metro' || isPegolottiConnectorId(id)
          ? await storage.invoiceDownloads.deferredFiles(id)
          : undefined,
      downloadInvoice: async (request, documentId) => {
        try {
          const response = await (invoiceBackfill
            ? storage.invoiceDownloads.downloadMetroBackfill(
                request,
                reportDownload,
                documentId,
                invoiceBackfill.intervalSeconds
              )
            : storage.invoiceDownloads.download(id, request, reportDownload, documentId))
          if (response && !response.ok) {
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
    if (!documentOperation && !firstOnly && accountKey) {
      try {
        await refreshCatalogue?.(supplier, accountKey, runId)
      } catch (error) {
        reportReadFailure('catalogue', error)
      }
    }
    if (invoiceBackfill) {
      return collection.invoiceBackfill
        ? { kind: 'completed', progress: collection.invoiceBackfill }
        : { kind: 'failed', failure: { code: 'operation-failed' } }
    }
  } catch (error) {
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
        ? [nextRun(), diagnostic.retryAt ?? ''].sort().at(-1)!
        : null,
      documentRecovery ? recovery : undefined
    )
    if (invoiceBackfill) {
      return { kind: 'failed', failure: diagnostic }
    }
  }
}
