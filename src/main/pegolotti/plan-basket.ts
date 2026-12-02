import * as z from 'zod'
import { pegolottiBasketNeedSchema } from '../../shared/pegolotti-basket-draft-edit'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
const cents = z.int().min(0).max(100_000_000)
const rate = z.int().min(0).max(10_000)

export const PegolottiBasketInputSchema = z
  .strictObject({
    needs: z.array(pegolottiBasketNeedSchema).max(40),
    terms: z
      .array(
        z.strictObject({
          supplierId: pegolottiLiveSupplierIdSchema,
          minimumCents: cents,
          deliveryCents: cents,
          freeDeliveryFromCents: cents.nullable(),
          immediateDiscounts: z.array(z.strictObject({ fromCents: cents, rateBps: rate })).max(12),
          deferredDiscountBps: rate.optional()
        })
      )
      .max(128)
  })
  .refine(
    ({ needs, terms }) =>
      new Set(needs.map(({ productId }) => productId)).size === needs.length &&
      new Set(terms.map(({ supplierId }) => supplierId)).size === terms.length &&
      needs.every(({ quantity, maximumQuantity }) => maximumQuantity >= quantity)
  )
