import { z } from 'zod'
import { pegolottiLiveSupplierIdSchema } from './pegolotti-supplier-id-schema'

const text = z.string().max(2048)
const quantity = z.number().finite().min(0).max(10_000)
export const connectorCartBaselineSchema = z.object({
  supplierId: pegolottiLiveSupplierIdSchema,
  lines: z
    .array(
      z.object({
        id: text.min(1),
        productId: text.min(1),
        name: text,
        quantity,
        amountCents: z.number().finite().nullable().optional(),
        variant: text.nullable().optional(),
        variantKey: text.nullable().optional(),
        minQuantity: quantity.nullable().optional(),
        quantityStep: quantity.nullable().optional()
      })
    )
    .max(500),
  totalCents: z.number().finite().nullable().optional(),
  totalTaxBasis: z.enum(['HT', 'TTC']).nullable().optional(),
  fulfillment: z.enum(['delivery', 'pickup']).nullable().optional()
})
export const connectorCartRecoverySnapshotSchema = z.strictObject({
  cart: connectorCartBaselineSchema,
  contextKey: z.array(text.nullable()).max(32).nullable()
})
export const connectorCartRecoverySchema = z.strictObject({
  id: z.string().uuid(),
  profileId: text.min(1),
  taskId: z.string().regex(/^task_[a-f0-9]{12}$/),
  manifestDigest: z.string().regex(/^[a-f0-9]{64}$/),
  accountFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  baseline: connectorCartRecoverySnapshotSchema,
  product: z.object({
    id: text.min(1),
    name: text,
    amountCents: z.number().finite().nullable(),
    taxBasis: z.enum(['HT', 'TTC']).nullable().optional(),
    reference: text.nullable().optional(),
    category: text.nullable().optional(),
    packaging: text.nullable().optional(),
    format: text.nullable().optional(),
    unit: text.nullable().optional(),
    variant: text.nullable().optional(),
    minQuantity: quantity.nullable().optional(),
    quantityStep: quantity.nullable().optional()
  }),
  lastConfirmed: connectorCartRecoverySnapshotSchema,
  pending: z
    .strictObject({ beforeQuantity: quantity, quantity, restoring: z.boolean() })
    .optional(),
  verifiedAt: z.number().finite().nonnegative().optional(),
  manualReviewRequired: z.literal(true).optional()
})
export type ConnectorCartRecovery = z.infer<typeof connectorCartRecoverySchema>
export type ConnectorCartRecoverySnapshot = z.infer<typeof connectorCartRecoverySnapshotSchema>

export function connectorCartRecoveryStatus(journal?: ConnectorCartRecovery): {
  nativeCartRecoveryPending?: true
  nativeCartRecoveryNeedsUser?: true
} {
  return journal && journal.verifiedAt === undefined
    ? journal.manualReviewRequired
      ? { nativeCartRecoveryNeedsUser: true }
      : { nativeCartRecoveryPending: true }
    : {}
}
