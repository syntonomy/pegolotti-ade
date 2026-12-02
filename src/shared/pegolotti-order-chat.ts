import * as z from 'zod'
import type { PegolottiOrder } from './pegolotti'

export function countOrderLinesToReview(order: PegolottiOrder): number {
  return order.lines.filter(
    (line) =>
      line.storeLink?.kind !== 'non-merchandise' &&
      (line.catalogueMatch?.status === 'ambiguous' || line.catalogueMatch?.status === 'unmatched')
  ).length
}

export const pegolottiOrderDocumentId = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-z0-9-]+$/)
export const pegolottiOrderChatInvoiceLimit = 20
export const pegolottiOrderSummarySchema = z.object({
  id: pegolottiOrderDocumentId,
  reference: z.string().min(1).max(256),
  orderedOn: z.iso.date().nullable(),
  source: z.enum(['portal', 'invoice']).optional(),
  sourceInvoiceId: pegolottiOrderDocumentId.optional(),
  sourceInvoiceIssuedOn: z.iso.date().nullish(),
  linkedInvoices: z
    .array(
      z.object({
        id: pegolottiOrderDocumentId,
        number: z.string().min(1).max(256)
      })
    )
    .max(pegolottiOrderChatInvoiceLimit)
    .optional(),
  totalCents: z.number().int().nullable()
})
