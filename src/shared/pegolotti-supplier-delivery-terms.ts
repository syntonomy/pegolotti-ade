import * as z from 'zod'

const label = z.string().trim().min(1).max(240)
const amount = z.strictObject({
  amountCents: z.number().int().nonnegative().safe(),
  taxBasis: z.enum(['HT', 'TTC'])
})

export const pegolottiDeliveryWeekdays = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday'
] as const

// Published delivery and ordering terms, kept apart from the minimums the cart enforces.
export const pegolottiSupplierDeliveryTermsSchema = z
  .strictObject({
    sourceUrl: z.url().max(2048),
    deliveryWeekdays: z.array(z.enum(pegolottiDeliveryWeekdays)).min(1).max(7).optional(),
    orderCutoff: z
      .strictObject({
        time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
        daysBeforeDelivery: z.number().int().min(0).max(14)
      })
      .optional(),
    deliveryFee: amount.optional(),
    freeDeliveryFrom: amount.optional(),
    zoneMinimums: z
      .array(z.strictObject({ zone: label, ...amount.shape }))
      .min(1)
      .max(20)
      .optional(),
    modificationDeadline: label.optional()
  })
  .refine(
    ({ sourceUrl, ...terms }) => sourceUrl && Object.values(terms).some((value) => value != null),
    'Indique au moins une condition de livraison publiée.'
  )

export type PegolottiSupplierDeliveryTerms = z.infer<typeof pegolottiSupplierDeliveryTermsSchema>
