import { z } from 'zod'

// Bump when order detail parsers learn to read tax basis or unit prices they used to miss.
export const supplierOrderPriceEvidenceRevision = 1

export const supplierOrderLineSchema = z.object({
  name: z.string(),
  reference: z.string().nullable(),
  gtin: z
    .string()
    .regex(/^\d{14}$/)
    .optional(),
  quantity: z.number().nonnegative().nullable(),
  billingUnit: z.string().trim().min(1).max(60).optional(),
  printedPackQuantity: z
    .string()
    .regex(/^\+?\d+(?:[.,]\d+)?$/)
    .optional(),
  unitPriceCents: z.number().int().nullable(),
  unitPriceDecimal: z
    .string()
    .regex(/^-?\d+\.\d{3,6}$/)
    .optional(),
  totalCents: z.number().int().nullable(),
  taxBasis: z.enum(['HT', 'TTC']).nullable(),
  promotion: z.boolean().optional()
})
