import * as z from 'zod'
import { pegolottiLiveSupplierIdSchema as supplierId } from './pegolotti-supplier-id-schema'
import {
  pegolottiCataloguePriceSchema,
  pegolottiPriceBasis,
  pegolottiPriceFulfillment
} from './pegolotti-catalogue-prices'

const offset = z.number().int().min(0).max(1_000_000)
const amountCents = z.number().int().nullable()
const taxBasis = z.enum(['HT', 'TTC']).nullable()
export const PEGOLOTTI_WEB_RECORD_PAGE_SIZE = 20

export const PegolottiWebOrdersParams = z.strictObject({
  supplierId: supplierId.optional(),
  offset: offset.default(0)
})

export const PegolottiWebCatalogueParams = z.strictObject({
  supplierId,
  offset: offset.default(0),
  query: z.string().trim().max(120).default('')
})

const order = z.object({
  id: z.string(),
  supplierId,
  reference: z.string(),
  date: z.string().nullable(),
  status: z.string().nullable(),
  amountCents,
  source: z.enum(['invoice', 'portal']),
  detailsStatus: z.enum(['available', 'unavailable']),
  lineCount: z.number().int().nonnegative(),
  lines: z.array(
    z.object({
      name: z.string(),
      quantity: z.number().nullable(),
      catalogueMatch: z.enum(['matched', 'unmatched', 'ambiguous'])
    })
  )
})

const product = z.object({
  id: z.string(),
  name: z.string(),
  reference: z.string().nullish(),
  category: z.string().nullish(),
  brand: z.string().nullish(),
  packaging: z.string().nullish(),
  format: z.string().nullish(),
  variant: z.string().nullish(),
  unit: z.string().nullish(),
  amountCents: amountCents.optional(),
  taxBasis: taxBasis.optional(),
  vatRate: z.number().nullable().optional(),
  priceBasis: pegolottiPriceBasis.nullish(),
  fulfillment: pegolottiPriceFulfillment.nullish(),
  prices: z.array(pegolottiCataloguePriceSchema).optional(),
  promotion: z.enum(['active', 'inactive']).nullish(),
  availability: z.enum(['available', 'unavailable', 'unknown']).optional(),
  observedAt: z.string()
})

export const PegolottiWebOrdersSchema = z.object({
  rows: z.array(order),
  nextOffset: offset.nullable()
})
export const PegolottiWebCatalogueSchema = z.object({
  rows: z.array(product),
  nextOffset: offset.nullable(),
  total: z.number().int().nonnegative()
})

export type PegolottiWebOrders = z.infer<typeof PegolottiWebOrdersSchema>
export type PegolottiWebCatalogue = z.infer<typeof PegolottiWebCatalogueSchema>
