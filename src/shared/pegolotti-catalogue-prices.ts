import * as z from 'zod'

export const pegolottiPriceBasis = z.enum(['pack', 'unit', 'kg', 'l'])
export const pegolottiPriceFulfillment = z.enum(['delivery', 'pickup'])
export const pegolottiCataloguePriceSchema = z.object({
  fulfillment: pegolottiPriceFulfillment,
  amountCents: z.number().int().nonnegative().safe(),
  taxBasis: z.enum(['HT', 'TTC']).nullish(),
  vatRate: z.number().min(0).max(100).nullish(),
  priceBasis: pegolottiPriceBasis.nullish(),
  unit: z.string().trim().min(1).max(240).nullish(),
  sourceLabel: z.string().trim().min(1).max(240).nullish(),
  sourceUrl: z.string().max(2048).nullish()
})

export type PegolottiCataloguePrice = z.infer<typeof pegolottiCataloguePriceSchema>
