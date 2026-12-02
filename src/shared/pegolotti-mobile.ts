import * as z from 'zod'
import { pegolottiMetroInvoiceProgressSchema } from './pegolotti-metro-invoice-backfill'
import { pegolottiLiveSupplierIdSchema } from './pegolotti-supplier-id-schema'

export const PEGOLOTTI_MOBILE_PDF_CHUNK_BYTES = 192 * 1024
export const PEGOLOTTI_MOBILE_PDF_MAX_BYTES = 32 * 1024 * 1024

export const PegolottiMobileStatusParams = z.strictObject({})
export const PegolottiWebSupplierOverviewParams = z.strictObject({
  supplierId: pegolottiLiveSupplierIdSchema,
  priceOffset: z.number().int().nonnegative().default(0),
  invoiceOffset: z.number().int().nonnegative().default(0)
})
export const PegolottiWebSupplierInvoicePdfParams = z.strictObject({
  supplierId: pegolottiLiveSupplierIdSchema,
  invoiceId: z.string().regex(/^[a-z0-9-]{1,128}$/),
  offset: z.number().int().min(0).max(PEGOLOTTI_MOBILE_PDF_MAX_BYTES)
})

const activityCount = z.int().nonnegative()
export const PegolottiWebActivitySchema = z.object({
  metro: pegolottiMetroInvoiceProgressSchema.nullable(),
  supplierWork: z
    .array(
      z.object({
        supplierId: pegolottiLiveSupplierIdSchema,
        supplierName: z.string().max(160),
        kind: z.enum(['collection', 'catalogue', 'promotions', 'invoices', 'orders']),
        phase: z.enum(['queued', 'starting', 'running', 'waiting', 'paused']),
        progress: z
          .object({
            count: activityCount,
            total: activityCount.nullable(),
            unit: z.enum(['reference', 'pdf'])
          })
          .optional()
      })
    )
    .optional(),
  promotionResults: z
    .array(
      z.object({
        supplierId: pegolottiLiveSupplierIdSchema,
        supplierName: z.string().max(160),
        check: z.object({
          status: z.enum(['done', 'failed', 'needs_login']),
          checkedAt: z.string().max(64),
          lastSuccessAt: z.string().max(64).nullable(),
          coverage: z.enum(['listed', 'partial']).nullable(),
          count: activityCount.nullable()
        })
      })
    )
    .optional(),
  invoiceAnalysis: z
    .object({
      supplierId: pegolottiLiveSupplierIdSchema.optional(),
      supplierName: z.string().max(160),
      completed: activityCount,
      total: activityCount
    })
    .nullable(),
  productReview: z
    .object({
      ordersExamined: activityCount,
      ordersToCheck: activityCount,
      ordersWaitingForCatalogue: activityCount,
      discovered: activityCount,
      concluded: activityCount,
      incomplete: activityCount
    })
    .nullable()
})
export type PegolottiWebActivity = z.infer<typeof PegolottiWebActivitySchema>
export const PegolottiWebActivitySubscribeParams = z.strictObject({})
export const PegolottiWebActivityEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('snapshot'), activity: PegolottiWebActivitySchema }),
  z.object({ type: z.literal('end') })
])
export type PegolottiWebActivityEvent = z.infer<typeof PegolottiWebActivityEventSchema>
const PegolottiWebTeamChannelSchema = z.object({
  sessionId: z.string().min(1),
  name: z.string().max(160)
})
export type PegolottiWebTeamChannel = z.infer<typeof PegolottiWebTeamChannelSchema>
export const PegolottiMobileStatusSchema = z.object({
  activity: PegolottiWebActivitySchema.optional(),
  activityStreaming: z.literal(true).optional(),
  teamChannels: z.array(PegolottiWebTeamChannelSchema).optional(),
  suppliers: z
    .array(z.object({ id: pegolottiLiveSupplierIdSchema, name: z.string().max(160) }))
    .optional()
})
export const PegolottiSupplierOverviewSchema = z.object({
  connectionStatus: z.enum(['needs_login', 'awaiting_login', 'checking', 'connected', 'failed']),
  monitoring: z.boolean(),
  lastSyncedAt: z.string().nullable(),
  prices: z.array(
    z.object({
      reference: z.string(),
      name: z.string(),
      unit: z.string(),
      currency: z.literal('EUR'),
      amountCents: z.number().int(),
      previousAmountCents: z.number().int().nullable(),
      observedAt: z.string(),
      taxBasis: z.enum(['HT', 'TTC']).nullish()
    })
  ),
  invoices: z.array(
    z.object({
      id: z.string(),
      number: z.string(),
      issuedOn: z.string().nullable(),
      totalCents: z.number().int().nullable(),
      currency: z.literal('EUR')
    })
  ),
  nextPriceOffset: z.number().int().nonnegative().nullable(),
  nextInvoiceOffset: z.number().int().nonnegative().nullable()
})
export const PegolottiMobileInvoicePdfChunkSchema = z.object({
  filename: z.string().regex(/^[A-Za-z0-9_-]{1,100}\.pdf$/),
  byteLength: z.number().int().min(1).max(PEGOLOTTI_MOBILE_PDF_MAX_BYTES),
  offset: z.number().int().nonnegative(),
  nextOffset: z.number().int().positive().nullable(),
  data: z
    .string()
    .min(1)
    .max((PEGOLOTTI_MOBILE_PDF_CHUNK_BYTES / 3) * 4)
})

export type PegolottiMobileStatus = z.infer<typeof PegolottiMobileStatusSchema>
export type PegolottiSupplierOverview = z.infer<typeof PegolottiSupplierOverviewSchema>
export type PegolottiMobileInvoicePdfChunk = z.infer<typeof PegolottiMobileInvoicePdfChunkSchema>
