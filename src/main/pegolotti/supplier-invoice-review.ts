import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type {
  PegolottiInvoiceAnalysis,
  PegolottiLiveSupplierId,
  PegolottiSupplierId
} from '../../shared/pegolotti'
import type {
  PegolottiInvoiceAnalysisActivity,
  PegolottiInvoiceAnalysisBacklogFocus
} from '../../shared/pegolotti-invoice-analysis-activity'
import type {
  PegolottiInvoiceCorrection,
  PegolottiInvoiceCorrectionReceipt
} from '../../shared/pegolotti-invoice-correction'
import {
  pegolottiInvoiceReviewLineSchema,
  type PegolottiInvoiceReview,
  type PegolottiInvoiceReviewTarget
} from '../../shared/pegolotti-invoice-review'
import { invoiceParserProfile, invoiceParserVersion } from './supplier-invoice-analysis-store'
import { PdfTextReaderUnavailableError } from '../google/google-pdf-text-client'
import {
  supplierInvoiceCorrectionCandidateHash,
  supplierInvoiceProofLines
} from './supplier-invoice-correction'
import type { SupplierStorage } from './supplier-storage'
import {
  analyseSupplierInvoicePdf,
  SupplierInvoiceAnalysisQueue
} from './supplier-invoice-analysis'
import type { SupplierAdapter } from './supplier-adapter'
import { parseSupplierInvoice } from './supplier-invoice-parser'
import { unavailable } from './supplier-invoice-text'
import type { PegolottiLogReporter } from './pegolotti-logs'

type PreviewReading = Pick<SupplierStorage, 'invoice' | 'invoiceAnalysisReference'>
type Analyse = (
  pdf: Uint8Array
) => Promise<Omit<Awaited<ReturnType<typeof analyseSupplierInvoicePdf>>, 'localRead'>>
type SupplierReader = (id: PegolottiLiveSupplierId) => SupplierAdapter | undefined

export function supplierInvoiceWorkflow(
  storage: SupplierStorage,
  supplier: SupplierReader,
  {
    onSupplierChange,
    report,
    onInvoiceAnalysisActivity
  }: {
    onSupplierChange?: (id: PegolottiSupplierId) => void
    report?: PegolottiLogReporter
    onInvoiceAnalysisActivity?: (activity: PegolottiInvoiceAnalysisActivity | null) => void
  }
) {
  const analysis = new SupplierInvoiceAnalysisQueue(
    storage,
    onSupplierChange,
    report,
    (id, text) => supplier(id)?.parseInvoice?.(text) ?? parseSupplierInvoice(id, text),
    (id) => supplier(id)?.invoiceLineHeaders ?? [],
    onInvoiceAnalysisActivity
  )
  return {
    analysis,
    backlogFocus(supplierIds: readonly PegolottiLiveSupplierId[]) {
      let focus: PegolottiInvoiceAnalysisBacklogFocus | undefined
      for (const supplierId of supplierIds) {
        const backlog = storage.invoiceAnalysisBacklog(supplierId)
        if (backlog?.parked) {
          return { supplierId, ...backlog }
        }
        if (backlog && (!focus || (!focus.reprocessing && backlog.reprocessing))) {
          focus = { supplierId, ...backlog }
        }
      }
      return focus
    },
    resumeAnalysis(supplierId: PegolottiLiveSupplierId): boolean {
      if (
        !supplier(supplierId) ||
        analysis.isBusy(supplierId) ||
        !storage.invoiceAnalysisBacklog(supplierId)?.parked
      ) {
        return false
      }
      analysis.enqueue(supplierId)
      return true
    },
    preview: supplierInvoiceReviewer(storage, supplier),
    confirm: supplierInvoiceConfirmer(storage, supplier, onSupplierChange),
    manualImportAccountKey: storage.invoiceImportAccountKey,
    documentaryNet: storage.invoiceRelations.documentaryNet,
    orderReview: storage.invoiceRelations.orderReview,
    confirmOrder(command: Parameters<SupplierStorage['invoiceRelations']['confirmOrder']>[0]) {
      const receipt = storage.invoiceRelations.confirmOrder(command)
      storage.restaurantStore.invalidatePurchases()
      onSupplierChange?.(command.supplierId)
      return receipt
    },
    relationTargets: storage.invoiceRelations.targets,
    previewRelation: storage.invoiceRelations.preview,
    confirmRelation(
      command: Parameters<SupplierStorage['invoiceRelations']['confirm']>[0],
      assertCurrent: () => void
    ) {
      assertCurrent()
      const receipt = storage.invoiceRelations.confirm(command)
      storage.restaurantStore.invalidatePurchases()
      onSupplierChange?.(command.supplierId)
      return receipt
    }
  }
}

function analyseInvoice(adapter: SupplierAdapter, id: PegolottiLiveSupplierId, pdf: Uint8Array) {
  return analyseSupplierInvoicePdf(
    id,
    pdf,
    (supplier, text) => adapter.parseInvoice?.(text) ?? parseSupplierInvoice(supplier, text),
    adapter.invoiceLineHeaders ?? []
  )
}

export function supplierInvoiceReviewer(
  storage: PreviewReading,
  activeAdapter: SupplierReader
): (target: PegolottiInvoiceReviewTarget) => Promise<PegolottiInvoiceReview> {
  return async (target) => {
    const { supplierId } = target
    const adapter = activeAdapter(supplierId)
    if (!adapter) {
      return { ...target, kind: 'invoice-review', status: 'stale' }
    }
    return previewSupplierInvoiceReview(
      storage,
      target,
      (pdf) => analyseInvoice(adapter, supplierId, pdf),
      () => activeAdapter(supplierId) === adapter,
      invoiceParserProfile(adapter)
    )
  }
}

export function supplierInvoiceConfirmer(
  storage: Pick<SupplierStorage, 'invoice' | 'invoiceCorrections' | 'restaurantStore'>,
  activeAdapter: SupplierReader,
  onPublished?: (id: PegolottiLiveSupplierId) => void
): (
  command: PegolottiInvoiceCorrection,
  assertCurrent: () => void
) => Promise<PegolottiInvoiceCorrectionReceipt> {
  return async (command, assertCurrent) => {
    assertCurrent()
    const receipt = storage.invoiceCorrections.receipt(command)
    if (receipt) {
      return receipt
    }
    const { supplierId, invoiceId } = command
    const adapter = activeAdapter(supplierId)
    if (!adapter) {
      throw new Error('Ce fournisseur n’est plus disponible.')
    }
    const { pdf } = storage.invoice(invoiceId, supplierId)
    if (invoiceReviewDigest(pdf) !== command.sourceHash) {
      throw new Error('Le PDF a changé. Relancez la relecture.')
    }
    const { analysis, pages } = await analyseInvoice(adapter, supplierId, pdf)
    assertCurrent()
    if (activeAdapter(supplierId) !== adapter) {
      throw new Error('Le fournisseur a changé. Relancez la relecture.')
    }
    const candidate = {
      analysis,
      pages,
      parserVersion: invoiceParserVersion(supplierId),
      parserProfile: invoiceParserProfile(adapter)
    }
    const result = storage.invoiceCorrections.confirm(command, candidate, adapter.orderSource)
    storage.restaurantStore.invalidatePurchases()
    onPublished?.(supplierId)
    return result
  }
}

export function invoiceReviewDigest(content: Uint8Array | string): string {
  return createHash('sha256').update(content).digest('hex')
}

export async function previewSupplierInvoiceReview(
  storage: PreviewReading,
  target: PegolottiInvoiceReviewTarget,
  analyse: Analyse,
  isCurrent: () => boolean,
  parserProfile: string | null = null
): Promise<PegolottiInvoiceReview> {
  const { supplierId, invoiceId } = target
  const base = { kind: 'invoice-review', supplierId, invoiceId } as const
  const pdf = storage.invoice(invoiceId, supplierId).pdf
  const saved = storage.invoiceAnalysisReference(supplierId, invoiceId)
  const recorded = saved && (JSON.parse(saved.result) as PegolottiInvoiceAnalysis)
  if (!saved || (recorded?.status !== 'partial' && recorded?.status !== 'unavailable')) {
    return { ...base, status: 'ineligible' }
  }
  const sourceHash = invoiceReviewDigest(pdf)
  const { analysis, pages, diagnostic } = await analyse(pdf).catch((error: unknown) => {
    if (error instanceof PdfTextReaderUnavailableError) {
      return { analysis: unavailable(), pages: 0, diagnostic: 'reader-failure' } as const
    }
    throw error
  })
  if (
    !isCurrent() ||
    !isDeepStrictEqual(saved, storage.invoiceAnalysisReference(supplierId, invoiceId))
  ) {
    return { ...base, status: 'stale' }
  }
  const currentPdf = storage.invoice(invoiceId, supplierId).pdf
  if (invoiceReviewDigest(currentPdf) !== sourceHash) {
    return { ...base, status: 'stale' }
  }
  const status =
    analysis.status === 'unavailable'
      ? 'unavailable'
      : isDeepStrictEqual(recorded, analysis)
        ? 'unchanged'
        : 'proposal'
  const parserVersion = invoiceParserVersion(supplierId)
  const candidate = { analysis, pages, parserVersion, parserProfile }
  const changed = status === 'proposal' ? supplierInvoiceProofLines(candidate, recorded) : []
  const canConfirm =
    changed.length > 0 &&
    (!recorded.documentType || recorded.documentType === analysis.documentType)
  const lines = (changed.length ? changed : supplierInvoiceProofLines(candidate)).map(
    ({ line, candidateLine }) => ({
      ...pegolottiInvoiceReviewLineSchema.parse(line),
      ...(canConfirm && { candidateLine })
    })
  )
  const confirmation = canConfirm
    ? {
        candidateHash: supplierInvoiceCorrectionCandidateHash(candidate),
        recordedLines: recorded.lines.flatMap((line, index) => {
          const proof = pegolottiInvoiceReviewLineSchema.safeParse(line)
          return proof.success ? [{ ...proof.data, recordedLine: index + 1 }] : []
        })
      }
    : undefined
  return {
    ...base,
    status,
    sourceHash,
    baselineHash: invoiceReviewDigest(JSON.stringify(saved)),
    invoiceNumber: (analysis.number ?? recorded.number)?.slice(0, 200) ?? null,
    recordedParserVersion: saved.parserVersion,
    parserVersion,
    recordedStatus: recorded.status,
    parsedStatus: analysis.status,
    ...(diagnostic && { diagnostic }),
    pages,
    parsedLines: analysis.lines.length,
    lines,
    confirmation
  }
}
