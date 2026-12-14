import * as z from 'zod'

const label = z.string().trim().min(1).max(500)
const amount = z.number().int().nonnegative().safe()
const quantity = z.number().nonnegative().finite()
const metadata = {
  id: z.string().min(1).max(240),
  label: label.optional(),
  message: z.string().trim().min(1).max(2000).optional(),
  scope: z.strictObject({
    kind: z.enum(['cart', 'products', 'category', 'unknown']),
    label: label.optional(),
    productIds: z.array(z.string().min(1).max(240)).min(1).max(1000).optional(),
    category: label.optional(),
    fulfillment: z.enum(['delivery', 'pickup']).nullable().optional()
  }),
  // Portal sentence that narrowed an observed unknown scope.
  refinement: z
    .strictObject({ from: z.literal('unknown-scope'), quote: z.string().trim().min(8).max(500) })
    .optional(),
  observedAt: z.iso.datetime(),
  sourceUrl: z.url().max(2048),
  blocksCheckout: z.boolean()
}

export const pegolottiSupplierOrderConditionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...metadata,
    kind: z.literal('minimum-quantity'),
    minimum: quantity.positive(),
    current: quantity.nullable(),
    unit: label
  }),
  z.strictObject({
    ...metadata,
    kind: z.literal('minimum-amount'),
    minimumCents: amount.positive(),
    currentCents: amount.nullable(),
    currency: z.literal('EUR'),
    taxBasis: z.enum(['HT', 'TTC']).nullable()
  }),
  z.strictObject({
    ...metadata,
    kind: z.literal('portal-blocker'),
    message: z.string().trim().min(1).max(2000)
  })
])

export const pegolottiSupplierOrderConditionsSchema = z
  .array(pegolottiSupplierOrderConditionSchema)
  .max(100)

export type PegolottiSupplierOrderCondition = z.infer<typeof pegolottiSupplierOrderConditionSchema>
