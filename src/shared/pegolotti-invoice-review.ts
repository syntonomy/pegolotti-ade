import * as z from 'zod'
import { pegolottiLiveSupplierIdSchema } from './pegolotti-supplier-id-schema'

export const pegolottiInvoiceReviewTargetSchema = z.object({
  supplierId: pegolottiLiveSupplierIdSchema,
  invoiceId: z.string().regex(/^[a-z0-9-]{1,128}$/u)
})
export const pegolottiInvoiceReviewRequestSchema = pegolottiInvoiceReviewTargetSchema.extend({
  profileId: z.string().min(1).max(128)
})
const sha256 = z.string().regex(/^[a-f0-9]{64}$/u)
export const pegolottiInvoiceReviewSourceSchema = pegolottiInvoiceReviewRequestSchema.extend({
  sourceHash: sha256.optional()
})
export const PEGOLOTTI_REVIEW_INVOICE_TOOL = 'relire_facture_fournisseur'
export const pegolottiInvoiceReviewToolInputSchema = z.object({
  fournisseur: pegolottiInvoiceReviewTargetSchema.shape.supplierId,
  facture: pegolottiInvoiceReviewTargetSchema.shape.invoiceId
})
export const PEGOLOTTI_INVOICE_REVIEW_LINE_LIMIT = 12

const invoiceReviewDiagnostic = z.enum([
  'no-text',
  'unrecognized-format',
  'password-required',
  'invalid-pdf',
  'reader-failure'
])

export const pegolottiInvoiceReviewLineSchema = z.object({
  candidateLine: z.int().positive().optional(),
  page: z.int().positive(),
  name: z.string().min(1).max(500),
  reference: z.string().max(256).nullable(),
  gtin: z.string().max(48).optional(),
  billingUnit: z.string().max(200).optional(),
  printedPackQuantity: z.string().max(200).optional(),
  quantity: z.number().nullable(),
  unitPriceCents: z.int().nullable(),
  unitPriceDecimal: z
    .string()
    .regex(/^\d{1,12}\.\d{3,6}$/u)
    .optional(),
  totalCents: z.int().nullable(),
  taxBasis: z.enum(['HT', 'TTC']).nullable(),
  promotion: z.boolean().optional()
})

const reviewTarget = pegolottiInvoiceReviewTargetSchema.extend({
  kind: z.literal('invoice-review')
})

export const pegolottiInvoiceReviewSchema = z.discriminatedUnion('status', [
  reviewTarget.extend({ status: z.enum(['stale', 'ineligible']) }),
  reviewTarget
    .extend({
      status: z.enum(['unchanged', 'proposal', 'unavailable']),
      invoiceNumber: z.string().max(200).nullable(),
      sourceHash: sha256,
      baselineHash: sha256,
      recordedParserVersion: z.int().positive(),
      parserVersion: z.int().positive(),
      recordedStatus: z.enum(['partial', 'unavailable']),
      parsedStatus: z.enum(['complete', 'partial', 'unavailable']),
      diagnostic: invoiceReviewDiagnostic.optional(),
      pages: z.int().nonnegative(),
      parsedLines: z.int().nonnegative(),
      lines: z.array(pegolottiInvoiceReviewLineSchema).max(PEGOLOTTI_INVOICE_REVIEW_LINE_LIMIT),
      confirmation: z
        .object({
          candidateHash: sha256,
          recordedLines: z.array(
            pegolottiInvoiceReviewLineSchema.extend({ recordedLine: z.int().positive() })
          )
        })
        .optional()
    })
    .refine(
      ({ lines, parsedLines, pages }) =>
        lines.length <= parsedLines && lines.every(({ page }) => page <= pages)
    )
])

export type PegolottiInvoiceReview = z.infer<typeof pegolottiInvoiceReviewSchema>
export type PegolottiInvoiceReviewDiagnostic = z.infer<typeof invoiceReviewDiagnostic>
export type PegolottiInvoiceReviewTarget = z.infer<typeof pegolottiInvoiceReviewTargetSchema>
export type PegolottiInvoiceReviewRequest = z.infer<typeof pegolottiInvoiceReviewRequestSchema>
export type PegolottiInvoiceReviewSource = z.infer<typeof pegolottiInvoiceReviewSourceSchema>

export function isPegolottiInvoiceReviewable(status: string | undefined): boolean {
  return status === 'partial' || status === 'unavailable'
}
