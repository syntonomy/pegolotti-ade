import * as z from 'zod'
import { PEGOLOTTI_LOG_CATEGORIES, type PegolottiLogCode } from './pegolotti-logs'
import { pegolottiLiveSupplierIdSchema } from './pegolotti-supplier-id-schema'

export const PEGOLOTTI_PROMOTION_RUN_TOOL = 'consulter_releve_promotions_fournisseur'
export const pegolottiPromotionRunIdSchema = z.string().regex(/^[\w-]{1,128}$/)

const timestamp = z.iso.datetime({ offset: true })
const receipt = z.object({
  status: z.enum(['done', 'failed', 'needs_login']),
  provenance: z.enum(['recorded', 'legacy']),
  checkedAt: timestamp,
  lastSuccessAt: timestamp.nullable(),
  coverage: z.enum(['listed', 'partial']).nullable(),
  count: z.int().nonnegative().nullable(),
  store: z.string().max(256).nullable(),
  failure: z
    .object({
      code: z.enum(Object.keys(PEGOLOTTI_LOG_CATEGORIES) as PegolottiLogCode[]),
      httpStatus: z.int().min(100).max(599).nullable(),
      retryAt: timestamp.nullable()
    })
    .nullable()
})

export const pegolottiPromotionRunCardSchema = z
  .object({
    kind: z.literal('promotion-run'),
    profileId: z.string().min(1).max(128),
    supplierId: pegolottiLiveSupplierIdSchema,
    supplierName: z.string().trim().min(1).max(80),
    automationId: pegolottiPromotionRunIdSchema,
    runId: pegolottiPromotionRunIdSchema,
    scheduledAt: timestamp,
    nativeStatus: z.enum([
      'pending',
      'dispatching',
      'dispatched',
      'completed',
      'skipped_precheck',
      'skipped_missed',
      'skipped_unavailable',
      'skipped_needs_interactive_auth',
      'dispatch_failed'
    ]),
    receipt: receipt.nullable()
  })
  .refine(
    ({ receipt }) =>
      receipt === null ||
      (receipt.status === 'done'
        ? receipt.failure === null
        : receipt.coverage === null && receipt.count === null)
  )

export type PegolottiPromotionRunCard = z.infer<typeof pegolottiPromotionRunCardSchema>
