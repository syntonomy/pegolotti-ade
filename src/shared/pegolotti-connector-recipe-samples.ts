import * as z from 'zod'

const json = z.json()
const path = z.string().min(1).max(240)
const write = z.discriminatedUnion('encoding', [
  z.strictObject({ path, encoding: z.literal('json'), body: json }),
  z.strictObject({ path, encoding: z.literal('form'), body: z.string().max(8000) })
])
/** Fictive invoice texts the declared invoiceLayout must read completely. */
export const pegolottiConnectorRecipeInvoiceTextsSchema = z
  .array(z.string().min(1).max(12_000))
  .min(1)
  .max(3)

export const pegolottiConnectorRecipeSamplesSchema = z.strictObject({
  account: json.optional(),
  catalogueFirst: json,
  catalogueNext: json.optional(),
  programReads: z
    .array(
      z.strictObject({
        path: z.string().min(1).max(2048),
        transport: z.enum(['http', 'rendered']).optional(),
        body: z.string().max(128 * 1024),
        contentType: z.string().max(120).default('application/json'),
        status: z.number().int().min(200).max(599).default(200)
      })
    )
    .max(128)
    .optional(),
  invoices: json.optional(),
  invoiceTexts: pegolottiConnectorRecipeInvoiceTextsSchema.optional(),
  orders: json.optional(),
  dispatchOffers: z.tuple([json, json]).optional(),
  cart: z.array(json).min(4).max(5).optional(),
  writes: z.array(write).min(3).max(4).optional(),
  promotionChecks: z
    .strictObject({
      partial: z.tuple([json, json]),
      settled: z.tuple([json, json])
    })
    .optional()
})

export type PegolottiConnectorRecipeSamples = z.infer<typeof pegolottiConnectorRecipeSamplesSchema>
