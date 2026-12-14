import * as z from 'zod'

const label = z.string().trim().min(1).max(240)
const sourceUrl = z.url().max(2048)
// 'unknown' keeps an amount published without HT/TTC; it is shown, never enforced.
const amount = z.strictObject({
  amountCents: z.number().int().nonnegative().safe(),
  taxBasis: z.enum(['HT', 'TTC', 'unknown'])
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

const schedule = {
  deliveryWeekdays: z.array(z.enum(pegolottiDeliveryWeekdays)).min(1).max(7).optional(),
  orderCutoff: z
    .strictObject({
      time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
      daysBeforeDelivery: z.number().int().min(0).max(14)
    })
    .optional(),
  freeDeliveryFrom: amount.optional()
}

const zoneTerms = z.strictObject({
  zone: label,
  sourceUrl,
  ...schedule,
  leadTime: label.optional(),
  deliveryFee: amount.extend({ per: label.optional() }).optional(),
  minimumOrder: amount.optional()
})

// Published delivery and ordering terms, kept apart from the minimums the cart enforces.
export const pegolottiSupplierDeliveryTermsSchema = z
  .strictObject({
    sourceUrl,
    ...schedule,
    deliveryFee: amount.optional(),
    zoneMinimums: z
      .array(z.strictObject({ zone: label, ...amount.shape }))
      .min(1)
      .max(20)
      .optional(),
    modificationDeadline: label.optional(),
    zones: z.array(zoneTerms).min(1).max(20).optional(),
    conflicts: z
      .array(
        z.strictObject({
          field: label,
          zone: label.optional(),
          values: z
            .array(z.strictObject({ text: label, sourceUrl }))
            .min(2)
            .max(6)
        })
      )
      .min(1)
      .max(20)
      .optional(),
    // Reviewed pages that publish no usable terms, so their absence is a sourced fact.
    review: z
      .strictObject({
        state: z.enum(['not-published', 'unreadable']),
        reason: z.string().trim().min(1).max(360),
        sources: z.array(sourceUrl).min(1).max(20)
      })
      .optional()
  })
  .refine(
    ({ sourceUrl, ...terms }) => sourceUrl && Object.values(terms).some((value) => value != null),
    'Indique au moins une condition de livraison publiée, ou la revue sourcée de leur absence.'
  )

export type PegolottiSupplierDeliveryTerms = z.infer<typeof pegolottiSupplierDeliveryTermsSchema>

export function deliveryTermsSources(terms: PegolottiSupplierDeliveryTerms | undefined): string[] {
  if (!terms) {
    return []
  }
  return [
    ...new Set([
      terms.sourceUrl,
      ...(terms.zones ?? []).map((zone) => zone.sourceUrl),
      ...(terms.conflicts ?? []).flatMap(({ values }) => values.map((value) => value.sourceUrl)),
      ...(terms.review?.sources ?? [])
    ])
  ]
}
