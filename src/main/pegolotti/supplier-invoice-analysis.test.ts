import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { PegolottiInvoiceAnalysis, PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiInvoiceAnalysisActivity } from '../../shared/pegolotti-invoice-analysis-activity'
import { pdfText } from '../google/google-pdf-text'
import type * as pdfClient from '../google/google-pdf-text-client'
import {
  PdfTextExtractionError,
  PdfTextReaderUnavailableError
} from '../google/google-pdf-text-client'
import {
  pdfTextFailureReason,
  type PdfTextReading
} from '../google/google-pdf-text-worker-protocol'
import { connectorRecipeInvoicePdf } from './connector-recipe-pdf'
import {
  analyseSupplierInvoicePdf,
  SupplierInvoiceAnalysisQueue
} from './supplier-invoice-analysis'
import { parseSupplierInvoice } from './supplier-invoice-parser'
import { SupplierStorage } from './supplier-storage'
import { supplierInvoiceWorkflow } from './supplier-invoice-review'
import { odooStandardInvoice } from './invoice-layout-samples.test-fixture'
import { readInvoiceLayout } from './invoice-layout-reader'
import { describeLayoutConnector } from './supplier-invoice-parser-profile'

const worker = vi.hoisted(() => ({ read: vi.fn<(data: Uint8Array) => Promise<PdfTextReading>>() }))

vi.mock('../google/google-pdf-text-client', async (original) => ({
  ...(await original<typeof pdfClient>()),
  pdfTextViaWorker: worker.read
}))

it('keeps blank PDF pages distinct from text in an unsupported supplier format', async () => {
  worker.read.mockImplementationOnce(pdfText).mockImplementationOnce(pdfText)
  const blank = connectorRecipeInvoicePdf([])
  const nonInvoice = connectorRecipeInvoicePdf(['Une page de texte sans donnees fournisseur.'])
  await expect(
    analyseSupplierInvoicePdf('connector-0123456789abcdef', blank, parseSupplierInvoice)
  ).resolves.toMatchObject({
    analysis: { status: 'unavailable', lines: [] },
    pages: 1,
    diagnostic: 'no-text'
  })
  await expect(
    analyseSupplierInvoicePdf('connector-0123456789abcdef', nonInvoice, parseSupplierInvoice)
  ).resolves.toMatchObject({
    analysis: { status: 'unavailable', lines: [] },
    pages: 1,
    diagnostic: 'unrecognized-format'
  })
})

it('keeps a malformed document separate from a protected PDF and a local reader failure', async () => {
  const malformed = Buffer.from('%PDF-1.4\nThis file has no PDF body.\n%%EOF', 'ascii')
  const protectedPdf = new Error('Enter the password')
  protectedPdf.name = 'PasswordException'
  worker.read
    .mockImplementationOnce(async (source) => {
      try {
        return await pdfText(source)
      } catch (error) {
        throw new PdfTextExtractionError('Reader detail', pdfTextFailureReason(error))
      }
    })
    .mockRejectedValueOnce(
      new PdfTextExtractionError('Reader detail', pdfTextFailureReason(protectedPdf))
    )
    .mockRejectedValueOnce(
      new PdfTextExtractionError(
        'Reader detail',
        pdfTextFailureReason(new Error('PDF worker document exception'))
      )
    )
    .mockRejectedValueOnce(new PdfTextReaderUnavailableError(new Error('PDF worker timed out')))
  const read = (source: Uint8Array) =>
    analyseSupplierInvoicePdf('connector-0123456789abcdef', source, parseSupplierInvoice)
  await expect(read(malformed)).resolves.toMatchObject({ pages: 0, diagnostic: 'invalid-pdf' })
  await expect(read(new Uint8Array())).resolves.toMatchObject({
    pages: 0,
    diagnostic: 'password-required'
  })
  await expect(read(new Uint8Array())).resolves.toMatchObject({
    pages: 0,
    diagnostic: 'reader-failure'
  })
  await expect(read(new Uint8Array())).rejects.toThrow('PDF worker timed out')
})

const parsePendingInvoice = (
  _supplierId: PegolottiLiveSupplierId,
  number: string
): PegolottiInvoiceAnalysis => ({
  status: 'partial',
  documentType: 'invoice',
  number,
  issuedOn: null,
  totalHtCents: null,
  totalTtcCents: null,
  lines: []
})

it('resumes a pending invoice without persisting a result from a stopped queue', async () => {
  const oldRead = Promise.withResolvers<PdfTextReading>()
  const oldReadStarted = Promise.withResolvers<void>()
  const resumedRead = Promise.withResolvers<PdfTextReading>()
  const resumedReadStarted = Promise.withResolvers<void>()
  worker.read.mockImplementationOnce(() => {
    oldReadStarted.resolve()
    return oldRead.promise
  })
  worker.read.mockImplementationOnce(() => {
    resumedReadStarted.resolve()
    return resumedRead.promise
  })

  const saved = new Map<string, string | null>()
  const activities: (PegolottiInvoiceAnalysisActivity | null)[] = []
  let persistedAtCompletion: string | null | undefined
  const queue = new SupplierInvoiceAnalysisQueue(
    {
      importManualInvoices: () => ({ imported: 0, duplicates: 0 }),
      invoiceAnalysisReference: () => null,
      pendingInvoiceIds: () => (saved.has('invoice-1') ? [] : ['invoice-1']),
      parkInvoiceAnalysis: () => false,
      reconcileRestaurantPurchases: () => undefined,
      invoice: (id) => ({ id, pdf: new Uint8Array([1, 2, 3]) }),
      saveInvoiceAnalysis: (_supplierId, id, analysis) => {
        saved.set(id, analysis.number)
      }
    },
    undefined,
    undefined,
    parsePendingInvoice,
    undefined,
    (activity) => {
      activities.push(activity)
      if (activity?.completed === 1) {
        persistedAtCompletion = saved.get('invoice-1')
      }
      throw new Error('Observer disconnected')
    }
  )

  queue.start(['connector-0123456789abcdef'])
  await oldReadStarted.promise
  const firstBatch = queue.readActivity()
  expect(firstBatch).toMatchObject({
    supplierId: 'connector-0123456789abcdef',
    total: 1,
    completed: 0
  })
  queue.stop()
  expect(queue.readActivity()).toBeNull()
  queue.start(['connector-0123456789abcdef'])
  oldRead.resolve({ text: 'ANCIEN-RÉSULTAT', pages: 1, textPageCount: 1 })
  await resumedReadStarted.promise
  expect(queue.readActivity()?.batchId).not.toBe(firstBatch?.batchId)
  expect(saved.has('invoice-1')).toBe(false)
  resumedRead.resolve({ text: 'FACTURE-2026-184', pages: 1, textPageCount: 1 })

  await vi.waitFor(() => {
    expect(saved.get('invoice-1')).toBe('FACTURE-2026-184')
    expect(queue.readActivity()).toBeNull()
  })
  queue.stop()
  expect(activities.filter((activity) => activity?.currentDocument)).toEqual([
    firstBatch,
    expect.objectContaining({ currentDocument: { invoiceId: 'invoice-1', title: undefined } })
  ])
  expect(persistedAtCompletion).toBe('FACTURE-2026-184')
})

it('retains a published reanalysis on local failure and resumes the exact stored PDF after reopening', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-parked-invoice-'))
  const changedHeaders = ['Article Nb Prix TVA Montant']
  const supplier = {
    id: 'connector-0123456789abcdef',
    name: 'Épicerie Exemple',
    description: '',
    orderSource: 'invoice'
  } as const
  const changedLayout = {
    ...odooStandardInvoice.layout,
    lines: { ...odooStandardInvoice.layout.lines, header: changedHeaders[0]!.split(' ') }
  }
  const configured = {
    ...supplier,
    connector: describeLayoutConnector(supplier, changedLayout),
    parseInvoice: (text: string) => readInvoiceLayout(changedLayout, text)
  }
  const first = { fileName: 'premiere.pdf', pdf: connectorRecipeInvoicePdf(['première']) }
  const second = { fileName: 'deuxieme.pdf', pdf: connectorRecipeInvoicePdf(['deuxième']) }
  const parsed = readInvoiceLayout(odooStandardInvoice.layout, odooStandardInvoice.text)
  const initial = new SupplierStorage(root, [supplier])
  initial.importManualInvoices(supplier.id, [first, second])
  const [firstId, secondId] = initial.pendingInvoiceIds(supplier.id, 2)
  initial.saveInvoiceAnalysis(supplier.id, firstId!, { ...parsed, status: 'partial' })

  const upgraded = new SupplierStorage(root, [configured])
  const interrupted = supplierInvoiceWorkflow(upgraded, () => configured, {})
  const reopened = new SupplierStorage(root, [configured])
  const resumed = supplierInvoiceWorkflow(reopened, () => configured, {})
  try {
    expect(upgraded.invoiceAnalysisProgress(supplier.id)).toMatchObject({
      partial: 1,
      pending: 1,
      reconstructedOrders: 1,
      backlog: { waiting: 1, reprocessing: 1, parked: 0 }
    })
    worker.read.mockRejectedValueOnce(
      new PdfTextReaderUnavailableError(new Error('Test global reader failure'))
    )
    interrupted.analysis.start([supplier.id])
    await vi.waitFor(() => expect(interrupted.analysis.isBusy(supplier.id)).toBe(false))
    interrupted.analysis.stop()

    expect(reopened.pendingInvoiceIds(supplier.id, 2)).toEqual([firstId, secondId])
    expect(await resumed.backlogFocus([supplier.id])).toMatchObject({
      supplierId: supplier.id,
      waiting: 1,
      reprocessing: 0,
      parked: 1,
      lastFailure: { stage: 'reader', failedAt: expect.any(String) }
    })
    expect(reopened.invoiceAnalysis(supplier.id, firstId!)).toMatchObject({ status: 'partial' })
    expect(reopened.invoiceAnalysisProgress(supplier.id)).toMatchObject({
      partial: 1,
      pending: 1,
      reconstructedOrders: 1
    })

    const currentText = odooStandardInvoice.text.replace(
      'Description Quantité Prix unitaire Taxes Montant',
      changedHeaders[0]!
    )
    worker.read
      .mockResolvedValueOnce({ text: currentText, pages: 1, textPageCount: 1 })
      .mockRejectedValueOnce(new PdfTextExtractionError('Protected fixture', 'password-required'))
    expect(await resumed.resumeAnalysis(supplier.id)).toBe(true)
    expect(await resumed.resumeAnalysis(supplier.id)).toBe(false)
    await vi.waitFor(() => expect(resumed.analysis.isBusy(supplier.id)).toBe(false))

    expect(reopened.invoiceAnalysisProgress(supplier.id)).toEqual({
      supplierId: supplier.id,
      stored: 2,
      complete: 1,
      partial: 0,
      unavailable: 1,
      pending: 0,
      reconstructedOrders: 1,
      lastLocalRead: { durationMs: expect.any(Number), completedAt: expect.any(String) }
    })
    expect(await resumed.backlogFocus([supplier.id])).toBeUndefined()
    expect(reopened.snapshot().orders).toEqual([
      expect.objectContaining({ sourceInvoiceId: firstId, detailsStatus: 'available' })
    ])
  } finally {
    interrupted.analysis.stop()
    resumed.analysis.stop()
    await rm(root, { recursive: true, force: true })
  }
})

it('reports a connector without an invoice layout as an incompatible response without reading lines', async () => {
  worker.read.mockResolvedValueOnce({
    text: 'Facture FAC/0042\nTotal HT : 24,90 EUR',
    pages: 1,
    textPageCount: 1
  })
  const supplierId = 'connector-0123456789abcdef'
  const saved: PegolottiInvoiceAnalysis[] = []
  const report = vi.fn()
  const queue = new SupplierInvoiceAnalysisQueue(
    {
      importManualInvoices: () => ({ imported: 0, duplicates: 0 }),
      invoiceAnalysisReference: () => null,
      pendingInvoiceIds: () => (saved.length ? [] : ['invoice-1']),
      parkInvoiceAnalysis: () => false,
      reconcileRestaurantPurchases: () => undefined,
      invoice: (id) => ({ id, pdf: new Uint8Array([1]) }),
      saveInvoiceAnalysis: (_supplierId, _id, analysis) => {
        saved.push(analysis)
      }
    },
    undefined,
    report
  )
  queue.start([supplierId])
  await vi.waitFor(() => expect(saved).toHaveLength(1))
  queue.stop()
  expect(saved[0]).toMatchObject({ status: 'unavailable', lines: [] })
  expect(report).toHaveBeenCalledWith({
    code: 'incompatible-response',
    operation: 'invoice-analysis',
    supplierId,
    invoiceId: 'invoice-1'
  })
})
