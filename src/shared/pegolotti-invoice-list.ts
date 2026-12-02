import * as z from 'zod'
import { pegolottiInvoiceFiltersSchema } from './pegolotti-invoice-record-filters'
import { pegolottiLiveSupplierIdSchema } from './pegolotti-supplier-id-schema'

export const pegolottiInvoiceListCardSchema = z.object({
  kind: z.literal('invoices'),
  supplierId: pegolottiLiveSupplierIdSchema.optional(),
  filters: pegolottiInvoiceFiltersSchema.optional(),
  total: z.int().nonnegative(),
  invoiceImport: z.enum(['portal', 'manual']).optional(),
  invoices: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        number: z.string().min(1).max(200).nullable(),
        issuedOn: z.iso.date().nullable(),
        totalCents: z.int().nullable(),
        currency: z.literal('EUR'),
        source: z.enum(['portal', 'manual']).optional(),
        fileName: z.string().min(1).max(255).optional(),
        analysisStatus: z.enum(['complete', 'partial', 'unavailable']).optional()
      })
    )
    .max(30)
})
