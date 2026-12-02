import * as z from 'zod'
import { pegolottiLiveSupplierIdSchema } from './pegolotti-supplier-id-schema'

const count = z.int().nonnegative()
export const pegolottiInvoiceQueueCardSchema = z.object({
  kind: z.literal('invoice-queue'),
  profileId: z.string().min(1).max(128),
  supplierId: pegolottiLiveSupplierIdSchema,
  supplierName: z.string().trim().min(1).max(160),
  invoiceImport: z.enum(['portal', 'manual']).nullable(),
  stored: count,
  complete: count,
  partial: count,
  unavailable: count,
  pending: count,
  reconstructedOrders: count,
  lastLocalRead: z.object({ durationMs: count, completedAt: z.iso.datetime() }).optional(),
  backlog: z
    .object({
      waiting: count,
      reprocessing: count,
      parked: count,
      lastFailure: z
        .object({
          stage: z.enum(['document', 'reader', 'publication']),
          failedAt: z.iso.datetime()
        })
        .optional()
    })
    .optional()
})

export type PegolottiInvoiceQueueCard = z.infer<typeof pegolottiInvoiceQueueCardSchema>

export const pegolottiInvoiceImportScopeSchema = z.strictObject({
  profileId: z.string().min(1).max(128)
})
export type PegolottiInvoiceImportScope = z.infer<typeof pegolottiInvoiceImportScopeSchema>
