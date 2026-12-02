import { ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import { isPegolottiPricePeriod, isPegolottiPriceSource } from '../../shared/pegolotti'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import { pegolottiDocumentPriceFocusSchema } from '../../shared/pegolotti-document-price-proof'
import { portalPriceComparison } from '../bots/pegolotti-price-variation'
import type { PegolottiService } from '../pegolotti'
import { encodeSupplierPdf } from '../pegolotti/supplier-invoice-file'
import { invoiceReviewDigest } from '../pegolotti/supplier-invoice-review'
import type { PegolottiInvoiceAnalysisUpdate } from '../../shared/pegolotti-invoice-analysis-activity'
import {
  pegolottiInvoiceReviewRequestSchema,
  pegolottiInvoiceReviewSourceSchema
} from '../../shared/pegolotti-invoice-review'
import { pegolottiInvoiceCorrectionRequestSchema } from '../../shared/pegolotti-invoice-correction'
import {
  invoiceProductProcessingOpenRequest,
  invoiceProductProcessingRequest
} from '../../shared/pegolotti-invoice-product-processing'
import {
  pegolottiInvoiceRelationCommandSchema,
  pegolottiInvoiceRelationPreviewSchema,
  pegolottiInvoiceRelationTargetsSchema
} from '../../shared/pegolotti-invoice-relations'
import {
  pegolottiInvoiceVersionDocumentRequestSchema,
  pegolottiInvoiceVersionListRequestSchema,
  type PegolottiInvoiceVersionScope
} from '../../shared/pegolotti-invoice-versions'
import { mainProcessState as state } from './main-process-state'
import { readPegolottiProductReviewActivity } from './pegolotti-product-review-activity'
import { openInvoiceProductProcessingLink } from './pegolotti-invoice-product-link'
import { registerPegolottiProductOrderCaseIpc } from './pegolotti-product-case-link'
import { registerPegolottiInvoiceOrderDecisionIpc } from './pegolotti-invoice-order-decision-ipc'
import { registerPegolottiSupplierRecordsIpc } from './pegolotti-supplier-records-ipc'

const priceSeriesSupplier = z.union([
  pegolottiLiveSupplierIdSchema,
  z.enum(['demo-grossiste', 'demo-marche'])
])
const priceSeriesQuery = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('portal'),
    supplierId: priceSeriesSupplier,
    reference: z.string().min(1).max(512),
    revision: z.number().int().nonnegative()
  }),
  z.object({
    source: z.enum(['order', 'invoice']),
    supplierId: priceSeriesSupplier,
    documentId: z.string().min(1).max(512),
    line: z.number().int().positive()
  })
])
const portalPriceFocus = z.object({
  profileId: z.string().min(1).max(128),
  supplierId: pegolottiLiveSupplierIdSchema,
  reference: z.string().min(1).max(512),
  revision: z.int().nonnegative()
})

function invoiceId(id: unknown): string {
  if (typeof id !== 'string' || id.length === 0 || id.length > 128) {
    throw new Error('Facture inconnue.')
  }
  return id
}

function assertInvoiceVersionProfile(scope: Pick<PegolottiInvoiceVersionScope, 'profileId'>): void {
  if (scope.profileId !== state.activeOrcaProfile?.profile.id) {
    throw new Error('Cette facture est indisponible dans le profil actif.')
  }
}

export function readPegolottiInvoiceAnalysisUpdate(
  service: PegolottiService,
  profileId: string,
  activity = service.invoiceAnalysisActivity()
): PegolottiInvoiceAnalysisUpdate {
  const backlog = activity
    ? undefined
    : service.invoiceWorkflow.backlogFocus(service.liveSupplierIds())
  return { profileId, activity, ...(backlog && { backlog }) }
}

export function registerPegolottiPurchaseRecordsIpc(
  fromMainWindow: (event: IpcMainInvokeEvent, start?: boolean) => PegolottiService
): void {
  registerPegolottiProductOrderCaseIpc(fromMainWindow)
  registerPegolottiInvoiceOrderDecisionIpc(fromMainWindow, assertInvoiceVersionProfile)
  registerPegolottiSupplierRecordsIpc(fromMainWindow, assertInvoiceVersionProfile)
  ipcMain.handle('pegolotti:metroInvoiceBackfill', (event) =>
    fromMainWindow(event, false).metroInvoiceBackfill.read()
  )
  ipcMain.handle('pegolotti:supplierDirectory', (event) =>
    fromMainWindow(event).supplierDirectory()
  )
  ipcMain.handle('pegolotti:invoiceAnalysisActivity', (event) => {
    const service = fromMainWindow(event, false)
    const profileId = state.activeOrcaProfile?.profile.id
    if (!profileId) {
      throw new Error('Le profil Pegolotti est en cours de démarrage.')
    }
    return readPegolottiInvoiceAnalysisUpdate(service, profileId)
  })
  ipcMain.handle('pegolotti:supplierInvoiceAnalysisProgress', (event, supplierId: unknown) =>
    fromMainWindow(event, false).supplierInvoiceAnalysisProgress(
      pegolottiLiveSupplierIdSchema.parse(supplierId)
    )
  )
  ipcMain.handle('pegolotti:resumeSupplierInvoiceAnalysis', (event, input: unknown) => {
    const service = fromMainWindow(event, false)
    const scope = z
      .strictObject({
        profileId: z.string().min(1).max(128),
        supplierId: pegolottiLiveSupplierIdSchema
      })
      .parse(input)
    assertInvoiceVersionProfile(scope)
    return (
      service.liveSupplierIds().includes(scope.supplierId) &&
      service.invoiceWorkflow.resumeAnalysis(scope.supplierId)
    )
  })
  ipcMain.handle('pegolotti:productReviewActivity', (event) => {
    fromMainWindow(event, false)
    const profileId = state.activeOrcaProfile?.profile.id
    if (!profileId) {
      throw new Error('Le profil Pegolotti est en cours de démarrage.')
    }
    return readPegolottiProductReviewActivity(profileId)
  })
  ipcMain.handle('pegolotti:priceMovements', (event, days: unknown, source: unknown = 'all') => {
    const service = fromMainWindow(event)
    if (!isPegolottiPricePeriod(days) || !isPegolottiPriceSource(source)) {
      throw new Error('Période ou source de prix inconnue.')
    }
    return service.prices.movements(days, source)
  })
  ipcMain.handle('pegolotti:priceSeries', (event, query: unknown) =>
    fromMainWindow(event).prices.series(priceSeriesQuery.parse(query))
  )
  ipcMain.handle('pegolotti:portalPriceMovement', async (event, input: unknown) => {
    const service = fromMainWindow(event, false)
    const { profileId, supplierId, reference, revision } = portalPriceFocus.parse(input)
    if (profileId !== state.activeOrcaProfile?.profile.id) {
      return null
    }
    const timeline = service.prices.timelineMovement({
      supplierId,
      source: 'portal',
      reference,
      revision
    })
    if (timeline) {
      return timeline
    }
    const comparison = portalPriceComparison(
      await service.priceHistory(supplierId, reference),
      undefined,
      revision
    )
    return profileId === state.activeOrcaProfile?.profile.id && comparison?.previous
      ? { ...comparison.current, previousAmountCents: comparison.previous.amountCents }
      : null
  })
  ipcMain.handle('pegolotti:documentPriceMovement', (event, input: unknown) => {
    const service = fromMainWindow(event, false)
    const focus = pegolottiDocumentPriceFocusSchema.parse(input)
    return focus.profileId === state.activeOrcaProfile?.profile.id
      ? (service.prices.timelineMovement(focus) ?? service.prices.documentMovement(focus))
      : null
  })
  ipcMain.handle('pegolotti:openInvoice', async (event, id: unknown) => {
    const service = fromMainWindow(event)
    if (await shell.openPath(await service.invoicePath(invoiceId(id)))) {
      throw new Error('Le PDF n’a pas pu être ouvert.')
    }
  })
  ipcMain.handle('pegolotti:readInvoicePdf', (event, rawId: unknown, rawScope?: unknown) => {
    const service = fromMainWindow(event, rawScope === undefined)
    const id = invoiceId(rawId)
    if (rawScope === undefined) {
      return service.readInvoicePdf(id)
    }
    const scope = pegolottiInvoiceReviewSourceSchema.parse(rawScope)
    if (scope.invoiceId !== id || scope.profileId !== state.activeOrcaProfile?.profile.id) {
      throw new Error('Cette facture est indisponible dans le profil actif.')
    }
    const pdf = service.supplierInvoiceDocument(scope.supplierId, id)
    if (scope.sourceHash && invoiceReviewDigest(pdf) !== scope.sourceHash) {
      throw new Error('Le PDF a changé. Relancez la relecture.')
    }
    return encodeSupplierPdf(pdf)
  })
  ipcMain.handle('pegolotti:invoiceVersions', (event, input: unknown) => {
    const service = fromMainWindow(event, false)
    const scope = pegolottiInvoiceVersionListRequestSchema.parse(input)
    assertInvoiceVersionProfile(scope)
    return service.invoiceVersions.list(scope.supplierId, scope.invoiceId, scope.before)
  })
  ipcMain.handle('pegolotti:readInvoiceVersionPdf', (event, input: unknown) => {
    const service = fromMainWindow(event, false)
    const scope = pegolottiInvoiceVersionDocumentRequestSchema.parse(input)
    assertInvoiceVersionProfile(scope)
    return encodeSupplierPdf(
      service.invoiceVersions.readPdf(scope.supplierId, scope.invoiceId, scope.versionId)
    )
  })
  ipcMain.handle('pegolotti:previewInvoiceReview', async (event, input: unknown) => {
    const service = fromMainWindow(event, false)
    const { profileId, ...target } = pegolottiInvoiceReviewRequestSchema.parse(input)
    const current = () =>
      state.activeOrcaProfile?.profile.id === profileId && !event.sender.isDestroyed()
    if (!current()) {
      throw new Error('Ce profil Pegolotti n’est pas actif.')
    }
    const result = await service.invoiceWorkflow.preview(target)
    return current() ? result : { ...target, kind: 'invoice-review', status: 'stale' }
  })
  ipcMain.handle('pegolotti:invoiceRelationTargets', (event, input: unknown) => {
    const service = fromMainWindow(event, false)
    const scope = pegolottiInvoiceRelationTargetsSchema.parse(input)
    assertInvoiceVersionProfile(scope)
    return service.invoiceWorkflow.relationTargets(scope)
  })
  ipcMain.handle('pegolotti:invoiceDocumentaryNet', (event, input: unknown) => {
    const service = fromMainWindow(event, false)
    const scope = pegolottiInvoiceReviewRequestSchema.parse(input)
    assertInvoiceVersionProfile(scope)
    return service.invoiceWorkflow.documentaryNet(scope.supplierId, scope.invoiceId)
  })
  ipcMain.handle('pegolotti:invoiceProductProcessing', (event, input: unknown) => {
    const service = fromMainWindow(event, false)
    const request = invoiceProductProcessingRequest.parse(input)
    return request.profileId === state.activeOrcaProfile?.profile.id
      ? service.orderCatalogueCases.invoiceDocuments.receipt(request)
      : null
  })
  ipcMain.handle('pegolotti:openInvoiceProductProcessing', (event, input: unknown) => {
    const service = fromMainWindow(event, false)
    const request = invoiceProductProcessingOpenRequest.parse(input)
    const frame = event.senderFrame
    return openInvoiceProductProcessingLink(
      service,
      request,
      () =>
        frame !== null && event.senderFrame === frame && fromMainWindow(event, false) === service
    )
  })
  ipcMain.handle('pegolotti:previewInvoiceRelation', (event, input: unknown) => {
    const service = fromMainWindow(event, false)
    const scope = pegolottiInvoiceRelationPreviewSchema.parse(input)
    assertInvoiceVersionProfile(scope)
    return service.invoiceWorkflow.previewRelation(scope)
  })
  ipcMain.handle('pegolotti:confirmInvoiceRelation', (event, input: unknown) => {
    const service = fromMainWindow(event, false)
    const {
      profileId,
      invoiceId: _invoiceId,
      targetId: _targetId,
      ...command
    } = pegolottiInvoiceRelationCommandSchema.parse(input)
    const profile = state.activeOrcaProfile
    const sender = event.senderFrame
    return service.invoiceWorkflow.confirmRelation(command, () => {
      if (
        profile?.profile.id !== profileId ||
        profile !== state.activeOrcaProfile ||
        !sender ||
        sender !== event.senderFrame ||
        fromMainWindow(event, false) !== service
      ) {
        throw new Error('Le profil Pegolotti a changé. Rouvre la vérification du document.')
      }
    })
  })
  ipcMain.handle('pegolotti:confirmInvoiceCorrection', (event, input: unknown) => {
    const service = fromMainWindow(event, false)
    const { profileId, ...command } = pegolottiInvoiceCorrectionRequestSchema.parse(input)
    const profile = state.activeOrcaProfile
    const sender = event.senderFrame
    const assertCurrent = () => {
      if (
        profile?.profile.id !== profileId ||
        profile !== state.activeOrcaProfile ||
        !sender ||
        sender !== event.senderFrame ||
        fromMainWindow(event, false) !== service
      ) {
        throw new Error('Le profil Pegolotti a changé. Relancez la relecture.')
      }
    }
    return service.invoiceWorkflow.confirm(command, assertCurrent)
  })
}

export function publishPegolottiInvoiceAnalysisActivity(
  update: PegolottiInvoiceAnalysisUpdate
): void {
  const window = state.mainWindow
  if (window && !window.isDestroyed() && state.activeOrcaProfile?.profile.id === update.profileId) {
    window.webContents.send('pegolotti:invoiceAnalysisActivityChanged', update)
  }
}
