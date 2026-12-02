import type {
  PegolottiInvoiceOrderDecision,
  PegolottiInvoiceOrderDecisionCommand,
  PegolottiInvoiceOrderDecisionScope,
  PegolottiInvoiceOrderReview
} from '../../shared/pegolotti-invoice-order-decision'
import type {
  PegolottiInvoiceDocumentaryNet,
  PegolottiInvoiceRelationCommand,
  PegolottiInvoiceRelationPreview,
  PegolottiInvoiceRelationPreviewRequest,
  PegolottiInvoiceRelationReceipt,
  PegolottiInvoiceRelationTargets,
  PegolottiInvoiceRelationTargetsResult
} from '../../shared/pegolotti-invoice-relations'
import type { PegolottiInvoiceVersionScope } from '../../shared/pegolotti-invoice-versions'

export type PegolottiInvoiceRelationsApi = {
  invoiceRelationTargets(
    input: PegolottiInvoiceRelationTargets
  ): Promise<PegolottiInvoiceRelationTargetsResult>
  previewInvoiceRelation(
    input: PegolottiInvoiceRelationPreviewRequest
  ): Promise<PegolottiInvoiceRelationPreview>
  confirmInvoiceRelation(
    input: PegolottiInvoiceRelationCommand
  ): Promise<PegolottiInvoiceRelationReceipt>
  invoiceOrderReview(
    input: PegolottiInvoiceOrderDecisionScope
  ): Promise<PegolottiInvoiceOrderReview | null>
  confirmInvoiceOrder(
    input: PegolottiInvoiceOrderDecisionCommand
  ): Promise<PegolottiInvoiceOrderDecision>
  invoiceDocumentaryNet(
    input: PegolottiInvoiceVersionScope
  ): Promise<PegolottiInvoiceDocumentaryNet>
}
