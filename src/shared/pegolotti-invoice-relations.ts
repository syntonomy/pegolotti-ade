import * as z from 'zod'
import { pegolottiInvoiceReviewRequestSchema } from './pegolotti-invoice-review'

const relationKind = z.enum(['credit', 'replacement'])
const relationAction = z.enum(['attach', 'withdraw'])
const documentId = pegolottiInvoiceReviewRequestSchema.shape.invoiceId
const pin = z.object({
  id: documentId,
  hash: z.string().regex(/^[a-f0-9]{64}$/u),
  revision: z.int().nonnegative()
})
export const PEGOLOTTI_PREPARE_INVOICE_RELATION_TOOL = 'preparer_rattachement_factures'

export const pegolottiInvoiceRelationTargetsSchema = pegolottiInvoiceReviewRequestSchema.extend({
  kind: relationKind,
  search: z.string().trim().max(120)
})

export const pegolottiInvoiceRelationPreviewSchema = pegolottiInvoiceReviewRequestSchema.extend({
  kind: relationKind,
  targetId: documentId,
  action: relationAction
})

export const pegolottiInvoiceRelationCommandSchema = pegolottiInvoiceRelationPreviewSchema
  .extend({
    commandId: z.uuid(),
    source: pin,
    target: pin,
    expectedEvent: z.int().positive().nullable(),
    expectedRevision: z.int().nonnegative(),
    evidence: z.string().trim().min(3).max(2000)
  })
  .refine(
    ({ invoiceId, targetId, source, target }) => source.id === invoiceId && target.id === targetId
  )

export type PegolottiInvoiceRelationKind = z.infer<typeof relationKind>
export type PegolottiInvoiceRelationTargets = z.infer<typeof pegolottiInvoiceRelationTargetsSchema>
export type PegolottiInvoiceRelationPreviewRequest = z.infer<
  typeof pegolottiInvoiceRelationPreviewSchema
>
export type PegolottiInvoiceRelationCommand = z.infer<typeof pegolottiInvoiceRelationCommandSchema>
export type PegolottiInvoiceRelationPin = z.infer<typeof pin>

export type PegolottiInvoiceRelationTarget = {
  id: string
  title: string
  issuedOn: string | null
}

export type PegolottiInvoiceRelationTargetsResult = {
  items: PegolottiInvoiceRelationTarget[]
  linkedTarget: PegolottiInvoiceRelationTarget | null
}

export type PegolottiInvoiceRelationPreview = {
  source: PegolottiInvoiceRelationPin
  target: PegolottiInvoiceRelationPin
  sourceTitle: string
  targetTitle: string
  expectedEvent: number | null
  expectedRevision: number
}

export const pegolottiInvoiceRelationProposalSchema = pegolottiInvoiceReviewRequestSchema.extend({
  kind: z.literal('invoice-relation-proposal'),
  targetId: documentId,
  relationKind,
  action: relationAction,
  sourceHash: pin.shape.hash,
  targetHash: pin.shape.hash,
  sourceRevision: z.int().nonnegative(),
  targetRevision: z.int().nonnegative(),
  expectedEvent: z.int().positive().nullable(),
  expectedRevision: z.int().nonnegative(),
  sourceTitle: z.string().min(1).max(512),
  targetTitle: z.string().min(1).max(512)
})

export type PegolottiInvoiceRelationProposal = z.infer<
  typeof pegolottiInvoiceRelationProposalSchema
>

export type PegolottiInvoiceRelationReceipt = {
  sequence: number
  confirmedAt: string
}

export type PegolottiInvoiceDocumentaryNet = {
  documentCount: number
  totals: {
    currency: string | null
    purchaseHtCents: number
    creditHtCents: number
    knownNetHtCents: number
    netDocumentaryHtCents: number | null
    unknownDocumentIds: string[]
  }[]
}
