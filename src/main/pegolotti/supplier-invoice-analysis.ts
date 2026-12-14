import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import { withoutPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import { randomUUID } from 'node:crypto'
import {
  isPegolottiLiveSupplierId,
  type PegolottiInvoiceAnalysis,
  type PegolottiLiveSupplierId,
  type PegolottiSupplierId
} from '../../shared/pegolotti'
import type {
  PegolottiInvoiceAnalysisActivity,
  PegolottiInvoiceLocalRead
} from '../../shared/pegolotti-invoice-analysis-activity'
import type { PegolottiInvoiceReviewDiagnostic } from '../../shared/pegolotti-invoice-review'
import { PdfTextExtractionError, pdfTextViaWorker } from '../google/google-pdf-text-client'
import { hasUnknownInvoiceColumns, parseSupplierInvoice } from './supplier-invoice-parser'
import type { ManualSupplierInvoicePdf } from './manual-supplier-invoices'
import type { SupplierStorage } from './database-worker/supplier-storage-client'
import type { PegolottiLogReporter } from './pegolotti-logs'
import { invoiceReconstructionDigest } from './supplier-invoice-reconstruction-digest'
import type { SupplierInvoiceAnalysisFailure } from './supplier-invoice-analysis-backlog'
import type { SupplierIdentity } from './supplier-adapter'
import { invoiceParserProfile } from './supplier-invoice-parser-profile'
import { supplierInvoiceAnalysisIssue } from './supplier-invoice-analysis-outcome'

const batchSize = 12
const maxAnalysisText = 250_000
type InvoiceStorage = AwaitableDatabaseMethods<
  Pick<
    SupplierStorage,
    | 'importManualInvoices'
    | 'invoice'
    | 'invoiceAnalysisReference'
    | 'pendingInvoiceIds'
    | 'parkInvoiceAnalysis'
    | 'reconcileRestaurantPurchases'
    | 'saveInvoiceAnalysis'
  >
>

export async function analyseSupplierInvoicePdf(
  supplierId: PegolottiLiveSupplierId,
  pdf: Uint8Array,
  parseInvoice: typeof parseSupplierInvoice
): Promise<{
  analysis: PegolottiInvoiceAnalysis
  layoutDrift: boolean
  pages: number
  localRead: PegolottiInvoiceLocalRead
  diagnostic?: PegolottiInvoiceReviewDiagnostic
}> {
  const started = performance.now()
  const reading = await pdfTextViaWorker(new Uint8Array(pdf)).catch((error: unknown) => {
    if (error instanceof PdfTextExtractionError) {
      return error
    }
    throw error
  })
  const localRead = {
    durationMs: Math.round(performance.now() - started),
    completedAt: new Date().toISOString()
  }
  if (reading instanceof PdfTextExtractionError) {
    return {
      analysis: parseInvoice(supplierId, ''),
      layoutDrift: false,
      pages: 0,
      localRead,
      diagnostic: reading.reason === 'read-failed' ? 'reader-failure' : reading.reason
    }
  }
  const { text, pages, textPageCount } = reading
  const noText = pages > 0 && textPageCount === 0
  if (text.length <= maxAnalysisText) {
    const analysis = parseInvoice(supplierId, text)
    const layoutDrift = hasUnknownInvoiceColumns(supplierId, text, analysis)
    const diagnostic = noText
      ? 'no-text'
      : layoutDrift || (textPageCount > 0 && analysis.status === 'unavailable')
        ? 'unrecognized-format'
        : undefined
    return {
      analysis,
      layoutDrift,
      pages,
      localRead,
      ...(diagnostic && { diagnostic })
    }
  }
  const end = text.lastIndexOf('\n', maxAnalysisText)
  const analysis = parseInvoice(supplierId, text.slice(0, Math.max(0, end)))
  return {
    analysis: analysis.status === 'complete' ? { ...analysis, status: 'partial' } : analysis,
    layoutDrift: false,
    pages,
    localRead,
    ...(noText && { diagnostic: 'no-text' })
  }
}

export class SupplierInvoiceAnalysisQueue {
  private readonly pending = new Set<PegolottiLiveSupplierId>()
  private activity: PegolottiInvoiceAnalysisActivity | null = null
  private lifetime = new AbortController()
  private running = false
  private started = false
  private currentSupplier?: PegolottiLiveSupplierId

  constructor(
    private readonly storage: InvoiceStorage,
    private readonly onSupplierChange?: (supplierId: PegolottiSupplierId) => void,
    private readonly report?: PegolottiLogReporter,
    private readonly parseInvoice = parseSupplierInvoice,
    private readonly readSupplier: (
      id: PegolottiLiveSupplierId
    ) => SupplierIdentity | undefined = () => undefined,
    private readonly onActivityChange?: (activity: PegolottiInvoiceAnalysisActivity | null) => void
  ) {}

  readActivity(): PegolottiInvoiceAnalysisActivity | null {
    return this.activity
  }

  isBusy(supplierId: PegolottiLiveSupplierId): boolean {
    return this.pending.has(supplierId) || this.currentSupplier === supplierId
  }

  private setActivity(activity: PegolottiInvoiceAnalysisActivity | null): void {
    if (this.activity === activity) {
      return
    }
    this.activity = activity
    try {
      this.onActivityChange?.(activity)
    } catch {
      // An activity observer can disconnect while the queue is running.
    }
  }

  start(supplierIds: readonly PegolottiSupplierId[]): void {
    if (this.started) {
      return
    }
    this.started = true
    if (this.lifetime.signal.aborted) {
      this.lifetime = new AbortController()
    }
    for (const id of supplierIds) {
      this.enqueue(id)
    }
  }

  stop(): void {
    this.started = false
    this.lifetime.abort()
    this.pending.clear()
    this.currentSupplier = undefined
    this.setActivity(null)
  }

  async importManualInvoices(
    supplierId: PegolottiLiveSupplierId,
    invoices: readonly ManualSupplierInvoicePdf[],
    expectedAccountKey?: string | null
  ) {
    const result = await this.storage.importManualInvoices(supplierId, invoices, expectedAccountKey)
    if (result.imported) {
      this.onSupplierChange?.(supplierId)
    }
    if (invoices.length) {
      this.enqueue(supplierId)
    }
    return result
  }

  enqueue(supplierId: PegolottiSupplierId): void {
    if (isPegolottiLiveSupplierId(supplierId) && !this.lifetime.signal.aborted) {
      this.pending.add(supplierId)
      withoutPegolottiDatabaseAuthority(() => this.pump())
    }
  }

  private pump(): void {
    const { signal } = this.lifetime
    if (this.running || !this.pending.size || signal.aborted) {
      return
    }
    this.running = true
    void Promise.resolve()
      .then(() => this.drain(signal))
      .finally(() => {
        this.running = false
        this.pump()
      })
  }

  private async drain(signal: AbortSignal): Promise<void> {
    for (const supplierId of this.pending) {
      if (signal.aborted) {
        return
      }
      this.currentSupplier = supplierId
      this.pending.delete(supplierId)
      let saved = false
      let attempted: Omit<SupplierInvoiceAnalysisFailure, 'failedAt'> | undefined
      try {
        const invoiceIds = await this.storage.pendingInvoiceIds(supplierId, batchSize)
        if (signal.aborted) {
          return
        }
        if (!invoiceIds.length) {
          continue
        }
        const batch = {
          batchId: randomUUID(),
          supplierId,
          startedAt: new Date().toISOString(),
          total: invoiceIds.length
        }
        let completed = 0
        this.setActivity({ ...batch, completed })
        for (const invoiceId of invoiceIds) {
          if (signal.aborted) {
            return
          }
          const parserProfile = invoiceParserProfile(this.readSupplier(supplierId))
          attempted = { invoiceId, parserProfile, stage: 'document' }
          const { pdf, title, source } = await this.storage.invoice(invoiceId, supplierId, true)
          const sourceHash = (attempted.sourceHash = invoiceReconstructionDigest(pdf))
          attempted.stage = 'reader'
          const startedAt = new Date().toISOString()
          this.setActivity({ ...batch, completed, currentDocument: { invoiceId, title } })
          const { analysis, layoutDrift, localRead } = await analyseSupplierInvoicePdf(
            supplierId,
            pdf,
            this.parseInvoice
          )
          if (signal.aborted) {
            return
          }
          if (parserProfile !== invoiceParserProfile(this.readSupplier(supplierId))) {
            this.pending.add(supplierId)
            break
          }
          attempted.stage = 'publication'
          const stored = await this.storage.invoiceAnalysisReference(supplierId, invoiceId)
          await this.storage.saveInvoiceAnalysis(
            supplierId,
            invoiceId,
            analysis,
            sourceHash,
            localRead
          )
          attempted = undefined
          saved = true
          completed += 1
          this.setActivity({ ...batch, completed })
          const issue = supplierInvoiceAnalysisIssue({
            layoutDrift,
            analysis,
            source,
            invoiceImport: this.readSupplier(supplierId)?.invoiceImport,
            storedResult: stored?.result
          })
          if (issue !== 'unchanged') {
            this.report?.(
              issue
                ? { code: issue, operation: 'invoice-analysis', supplierId, invoiceId }
                : { succeeded: ['invoice-analysis'], supplierId, startedAt, invoiceId }
            )
          }
          this.onSupplierChange?.(supplierId)
        }
        if (invoiceIds.length === batchSize) {
          this.pending.add(supplierId)
        }
      } catch {
        this.report?.({ code: 'operation-failed', operation: 'invoice-analysis', supplierId })
        if (!signal.aborted && attempted) {
          try {
            if (
              await this.storage.parkInvoiceAnalysis(supplierId, {
                ...attempted,
                failedAt: new Date().toISOString()
              })
            ) {
              this.onSupplierChange?.(supplierId)
            }
          } catch {
            // A storage outage can also prevent persisting the failure.
          }
        }
      } finally {
        try {
          if (saved && !signal.aborted) {
            await this.storage.reconcileRestaurantPurchases(supplierId, 'invoice-analysis')
            if (!signal.aborted) {
              this.onSupplierChange?.(supplierId)
            }
          }
        } catch {
          if (!signal.aborted) {
            this.report?.({ code: 'operation-failed', operation: 'invoice-analysis', supplierId })
          }
        } finally {
          this.currentSupplier = undefined
          this.setActivity(null)
        }
      }
    }
  }
}
