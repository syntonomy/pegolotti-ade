import type { PegolottiLiveSupplierId } from './pegolotti'

export type PegolottiInvoiceAnalysisFailureStage = 'document' | 'reader' | 'publication'

export type PegolottiInvoiceLocalRead = Readonly<{
  durationMs: number
  completedAt: string
}>

export type PegolottiInvoiceAnalysisBacklog = Readonly<{
  waiting: number
  reprocessing: number
  parked: number
  lastFailure?: Readonly<{
    stage: PegolottiInvoiceAnalysisFailureStage
    failedAt: string
  }>
}>

export type PegolottiInvoiceAnalysisBacklogFocus = PegolottiInvoiceAnalysisBacklog & {
  supplierId: PegolottiLiveSupplierId
}

/** Counts all stored PDFs for one supplier, independently of an individual collection. */
export type PegolottiInvoiceAnalysisProgress = {
  supplierId: PegolottiLiveSupplierId
  stored: number
  complete: number
  partial: number
  unavailable: number
  /** Stored PDFs with no persisted analysis. A reanalysis retains its previous status. */
  pending: number
  reconstructedOrders: number
  backlog?: PegolottiInvoiceAnalysisBacklog
  lastLocalRead?: PegolottiInvoiceLocalRead
}

/** An active extraction batch. The counts describe this batch and restart with the worker. */
export type PegolottiInvoiceAnalysisActivity = Readonly<{
  batchId: string
  supplierId: PegolottiLiveSupplierId
  startedAt: string
  completed: number
  total: number
  currentDocument?: Readonly<{ invoiceId: string; title?: string }>
}>

export type PegolottiInvoiceAnalysisUpdate = Readonly<{
  profileId: string
  activity: PegolottiInvoiceAnalysisActivity | null
  backlog?: PegolottiInvoiceAnalysisBacklogFocus
}>
