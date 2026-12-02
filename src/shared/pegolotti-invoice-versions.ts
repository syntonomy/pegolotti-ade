import { z } from 'zod'
import { pegolottiInvoiceReviewRequestSchema } from './pegolotti-invoice-review'

export const pegolottiInvoiceVersionListRequestSchema = pegolottiInvoiceReviewRequestSchema.extend({
  before: z.int().positive().optional()
})

export const pegolottiInvoiceVersionDocumentRequestSchema =
  pegolottiInvoiceReviewRequestSchema.extend({
    versionId: z.string().regex(/^version-[a-f0-9]{64}$/u)
  })

export type PegolottiInvoiceVersionScope = z.infer<typeof pegolottiInvoiceReviewRequestSchema>
export type PegolottiInvoiceVersionListRequest = z.infer<
  typeof pegolottiInvoiceVersionListRequestSchema
>
export type PegolottiInvoiceVersionDocumentRequest = z.infer<
  typeof pegolottiInvoiceVersionDocumentRequestSchema
>

export type PegolottiInvoiceVersionPage = {
  items: {
    id: string
    number: string
    issuedOn: string | null
    observedAt: string
    totalCents: number | null
    currency: string
  }[]
  nextBefore: number | null
}
