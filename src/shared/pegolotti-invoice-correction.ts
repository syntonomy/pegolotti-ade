import * as z from 'zod'
import {
  PEGOLOTTI_INVOICE_REVIEW_LINE_LIMIT,
  pegolottiInvoiceReviewRequestSchema,
  pegolottiInvoiceReviewTargetSchema
} from './pegolotti-invoice-review'

const digest = z.string().regex(/^[a-f0-9]{64}$/u)
const sourceProof = {
  sourceHash: digest,
  baselineHash: digest,
  candidateHash: digest
}
const line = z.int().positive()
const confirmation = {
  ...sourceProof,
  commandId: z.uuid(),
  confirmed: z.literal(true),
  lines: z
    .array(z.object({ candidateLine: line, replacesLine: line.nullable() }))
    .min(1)
    .max(PEGOLOTTI_INVOICE_REVIEW_LINE_LIMIT)
}

export const pegolottiInvoiceCorrectionSchema =
  pegolottiInvoiceReviewTargetSchema.extend(confirmation)
export const pegolottiInvoiceCorrectionRequestSchema =
  pegolottiInvoiceReviewRequestSchema.extend(confirmation)

export const pegolottiInvoiceCorrectionReceiptSchema = pegolottiInvoiceReviewTargetSchema.extend({
  ...sourceProof,
  commandId: confirmation.commandId,
  confirmedAt: z.iso.datetime(),
  lines: z.array(z.object({ candidateLine: line, savedLine: line }))
})

export type PegolottiInvoiceCorrection = z.infer<typeof pegolottiInvoiceCorrectionSchema>
export type PegolottiInvoiceCorrectionRequest = z.infer<
  typeof pegolottiInvoiceCorrectionRequestSchema
>
export type PegolottiInvoiceCorrectionReceipt = z.infer<
  typeof pegolottiInvoiceCorrectionReceiptSchema
>
