import * as z from 'zod'
import type { GptDispatchData, GptDispatchSettings } from './gpt-dispatch/snapshot'

type Stock = NonNullable<GptDispatchSettings['stock']>
type GptBasketStockRows = Omit<Stock, 'enabled'>

const identifier = z.string().trim().min(1).max(240)
const storageRegime = z.enum(['ambient', 'chilled', 'frozen'])
const zoneRow = z.object({
  id: identifier,
  name: z.string(),
  capacity: z.number().nonnegative().nullable(),
  occupied: z.number().nonnegative().nullable(),
  unit: z.enum(['m3', 'pallet', 'kg']),
  storageRegime: storageRegime.nullish()
})
const dimensions = z.object({
  length: z.number().positive(),
  width: z.number().positive(),
  height: z.number().positive()
})
const footprintRow = z.object({
  offerId: identifier,
  zoneId: z.string().max(240).default(''),
  perPack: z.number().nonnegative().nullish(),
  dimensionsCm: z.unknown().transform((value) => dimensions.safeParse(value).data ?? null),
  storageRegime: storageRegime.nullish(),
  productId: identifier.nullish(),
  sourceText: z.string().optional()
})
const policyRow = z.object({
  productId: identifier,
  allowedZoneIds: z.array(identifier).optional(),
  allowedRegimes: z.array(storageRegime).optional()
})

export function parseGptBasketStockRows(settings: {
  zones: unknown[]
  offerFootprints: unknown[]
  productStorage: unknown[]
}): GptBasketStockRows {
  const valid = <T>(entries: unknown[], row: z.ZodType<T>): T[] =>
    entries.flatMap((entry) => {
      const parsed = row.safeParse(entry)
      return parsed.success ? [parsed.data] : []
    })
  return {
    zones: valid(settings.zones, zoneRow).map(({ storageRegime, ...zone }) => ({
      ...zone,
      storageRegime: storageRegime ?? null
    })),
    offerFootprints: valid(settings.offerFootprints, footprintRow).map(
      ({ perPack, ...footprint }) => ({
        ...footprint,
        perPack: perPack ?? null
      })
    ),
    productStorage: valid(settings.productStorage, policyRow)
  }
}

export function projectGptBasketStock(data: GptDispatchData, stock: GptBasketStockRows): Stock {
  const offerIds = new Set(data.scenario.offers.map(({ id }) => id))
  const productIds = new Set(data.catalog?.needProducts?.map(({ productId }) => productId))
  const policies = new Map<string, NonNullable<Stock['productStorage']>[number] | null>()
  for (const policy of stock.productStorage ?? []) {
    if (productIds.has(policy.productId)) {
      policies.set(policy.productId, policies.has(policy.productId) ? null : policy)
    }
  }
  const footprints = new Map<string, NonNullable<Stock['offerFootprints']>[number] | null>()
  for (const footprint of stock.offerFootprints ?? []) {
    const { offerId, productId } = footprint
    if (offerIds.has(offerId) && (!productId || productIds.has(productId))) {
      const key = JSON.stringify([offerId, footprint.zoneId])
      footprints.set(key, footprints.has(key) ? null : footprint)
    }
  }
  return {
    enabled: true,
    zones: stock.zones,
    offerFootprints: [...footprints.values()].filter((value) => value !== null),
    productStorage: [...policies.values()].filter((value) => value !== null)
  }
}
