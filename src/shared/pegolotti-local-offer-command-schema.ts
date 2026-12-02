import { z } from 'zod'
import { pegolottiLiveSupplierIdSchema } from './pegolotti-supplier-id-schema'

export const pegolottiLocalOfferTargetSchema = z.strictObject({
  supplierId: pegolottiLiveSupplierIdSchema,
  productId: z.string().min(1).max(240)
})

const version = pegolottiLocalOfferTargetSchema.extend({
  id: z.uuid(),
  expectedRevision: z.int().nonnegative()
})

export const pegolottiLocalOfferFactsSchema = z.strictObject({
  pack: z.string().trim().max(240),
  amountHtCents: z.int().min(0).max(100_000_000).nullable(),
  priceDate: z.iso.date().nullable(),
  validUntil: z.iso.date().nullable(),
  deliveryTerms: z.string().trim().max(2000),
  sourceExcerpt: z.string().trim().max(4000)
})

const save = version.extend({ kind: z.literal('save'), facts: pegolottiLocalOfferFactsSchema })
const publish = version.extend({ kind: z.literal('publish') })
const archive = version.extend({ kind: z.literal('archive') })
const profile = { profileId: z.string().min(1).max(128) }

export const pegolottiLocalOfferEditSchema = z.discriminatedUnion('kind', [save, publish, archive])
export const pegolottiLocalOfferCommandSchema = z.discriminatedUnion('kind', [
  save.extend(profile),
  publish.extend(profile),
  archive.extend(profile)
])
