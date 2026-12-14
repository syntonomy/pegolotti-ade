import { z } from 'zod'
import { pegolottiInvoiceReviewRequestSchema } from './pegolotti-invoice-review'
import { pegolottiLiveSupplierIdSchema } from './pegolotti-supplier-id-schema'

export const pegolottiInvoiceOrderDecisionScope = pegolottiInvoiceReviewRequestSchema.extend({
  supplierId: pegolottiLiveSupplierIdSchema
})

export const pegolottiInvoiceOrderDecisionCommand = pegolottiInvoiceOrderDecisionScope.extend({
  orderId: z.string().min(1).max(512),
  proof: z.string().regex(/^[a-f0-9]{64}$/u),
  expectedDecision: z.int().positive().nullable(),
  reason: z.string().trim().min(3).max(2000)
})

export type PegolottiInvoiceOrderDecisionScope = z.infer<typeof pegolottiInvoiceOrderDecisionScope>
export type PegolottiInvoiceOrderDecisionCommand = z.infer<
  typeof pegolottiInvoiceOrderDecisionCommand
>

export type PegolottiInvoiceOrderChoice = {
  id: string
  reference: string
  orderedOn: string | null
}

export type PegolottiInvoiceOrderDecision = {
  sequence: number
  orderId: string
  reference: string
  reason: string
  confirmedAt: string
}

export type PegolottiInvoiceOrderReview = {
  references: string[]
  orders: PegolottiInvoiceOrderChoice[]
  proof: string
  expectedDecision: number | null
  confirmed: PegolottiInvoiceOrderDecision | null
  previous: PegolottiInvoiceOrderDecision[]
}
