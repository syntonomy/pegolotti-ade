import { z } from 'zod'
import type { Bot } from './bot-types'
import type { PegolottiStoreUnit } from './pegolotti-restaurant-store'

export const PEGOLOTTI_SUPPLIER_DISCOVERY_CHANNEL = 'pegolotti:supplierDiscovery:changed'

const label = (max: number) => z.string().trim().min(1).max(max)
export const pegolottiDiscoveryProfileSchema = label(160)
export const pegolottiDiscoveryProductSchema = z.strictObject({ productId: z.uuid() })
export const pegolottiDiscoveryTargetSchema = pegolottiDiscoveryProductSchema.extend({
  profileId: pegolottiDiscoveryProfileSchema
})
export const pegolottiDiscoveryOfferTargetSchema = pegolottiDiscoveryTargetSchema.extend({
  offerId: z.uuid()
})
export const pegolottiDiscoveryDecisionSchema = pegolottiDiscoveryOfferTargetSchema.extend({
  decision: z.enum(['pending', 'accepted', 'rejected'])
})
export const pegolottiDiscoveryPreferenceSchema = pegolottiDiscoveryTargetSchema.extend({
  enabled: z.boolean(),
  notes: z.string().trim().max(1200).optional()
})

export const pegolottiDiscoveryEvidenceSchema = z.strictObject({
  supplierName: label(150),
  name: label(240),
  sourceUrl: z.url({ protocol: /^https$/ }).max(2048),
  reference: label(120).optional(),
  packaging: label(180).optional(),
  price: z
    .strictObject({
      amountCents: z.number().int().nonnegative().max(100_000_000),
      currency: z.string().regex(/^[A-Z]{3}$/),
      taxBasis: z.enum(['HT', 'TTC']).optional()
    })
    .optional(),
  evidence: label(600),
  comparison: label(600).optional()
})

export type PegolottiDiscoveryTarget = z.infer<typeof pegolottiDiscoveryTargetSchema>
export type PegolottiDiscoveryOfferTarget = z.infer<typeof pegolottiDiscoveryOfferTargetSchema>
export type PegolottiDiscoveryDecision = z.infer<typeof pegolottiDiscoveryDecisionSchema>
export type PegolottiDiscoveryPreference = z.infer<typeof pegolottiDiscoveryPreferenceSchema>
export type PegolottiDiscoveryEvidence = z.infer<typeof pegolottiDiscoveryEvidenceSchema>
export type PegolottiDiscoveryOffer = PegolottiDiscoveryEvidence & {
  id: string
  productId: string
  foundAt: string
  observedAt: string
  readAt: string | null
  decision: PegolottiDiscoveryDecision['decision']
}

export type PegolottiDiscoveryProduct = {
  productId: string
  name: string
  unit: PegolottiStoreUnit
  offerCount: number
  unreadCount: number
  enabled: boolean
  notes: string
  /** The first monitoring search failed: `retrying` until its last retry, then `failed`. */
  firstSearch?: 'retrying' | 'failed'
}

export type PegolottiDiscoveryInbox = {
  products: PegolottiDiscoveryProduct[]
  unreadCount: number
}

export type PegolottiSupplierDiscoveryApi = {
  inbox(profileId: string): Promise<PegolottiDiscoveryInbox>
  product(input: PegolottiDiscoveryTarget): Promise<PegolottiDiscoveryProduct>
  offers(input: PegolottiDiscoveryTarget): Promise<PegolottiDiscoveryOffer[]>
  markRead(input: PegolottiDiscoveryOfferTarget): Promise<boolean>
  decide(input: PegolottiDiscoveryDecision): Promise<boolean>
  savePreference(input: PegolottiDiscoveryPreference): Promise<void>
  search(input: PegolottiDiscoveryTarget): Promise<Bot>
  prepareAssistant(): Promise<Bot>
  onChanged(callback: (profileId: string) => void): () => void
}
