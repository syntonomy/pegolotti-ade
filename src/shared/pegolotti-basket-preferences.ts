import * as z from 'zod'
import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from './pegolotti'
import { pegolottiBasketDraftScopeSchema } from './pegolotti-basket-draft-edit'
import { pegolottiPriceFulfillment as fulfillment } from './pegolotti-catalogue-prices'
import type { PegolottiBasketResult } from './pegolotti-basket'

export const PEGOLOTTI_BASKET_OFFER_PRICES = ['same-day-catalogue', 'live-reread'] as const
export const PEGOLOTTI_SUPPLIER_MINIMUM_SCOPES = ['order', 'category'] as const

const supplierId = z.custom<PegolottiLiveSupplierId>(isPegolottiLiveSupplierId)
const minimumScope = z.enum(PEGOLOTTI_SUPPLIER_MINIMUM_SCOPES)

export const pegolottiBasketPreferencesSchema = z.object({
  offerPrices: z.enum(PEGOLOTTI_BASKET_OFFER_PRICES).catch('same-day-catalogue'),
  minimumScopes: z.record(z.string(), minimumScope).catch({}),
  fulfillments: z.record(z.string(), fulfillment).catch({}),
  habitualNeeds: z.boolean().catch(true)
})

export type PegolottiBasketPreferences = z.infer<typeof pegolottiBasketPreferencesSchema>
export type PegolottiSupplierMinimumScope = z.infer<typeof minimumScope>
export type PegolottiPriceFulfillment = z.infer<typeof fulfillment>
export type PegolottiOrderFulfillments = Partial<
  Record<PegolottiLiveSupplierId, PegolottiPriceFulfillment>
>

export const defaultPegolottiBasketPreferences: PegolottiBasketPreferences = {
  offerPrices: 'same-day-catalogue',
  minimumScopes: {},
  fulfillments: {},
  habitualNeeds: true
}

export const pegolottiBasketPreferencesUpdateSchema = z.union([
  z.strictObject({
    profileId: z.string().min(1).max(128),
    offerPrices: z.enum(PEGOLOTTI_BASKET_OFFER_PRICES)
  }),
  z.strictObject({
    profileId: z.string().min(1).max(128),
    supplierId,
    minimumScope
  }),
  z.strictObject({
    profileId: z.string().min(1).max(128),
    supplierId,
    fulfillment
  }),
  z.strictObject({
    profileId: z.string().min(1).max(128),
    habitualNeeds: z.boolean()
  })
])

/** The screen's one-off delivery or pickup choice for the order being calculated. */
export const pegolottiBasketCalculationScopeSchema = pegolottiBasketDraftScopeSchema.extend({
  fulfillments: z.partialRecord(supplierId, fulfillment).optional()
})

export type PegolottiBasketCalculationScope = z.infer<typeof pegolottiBasketCalculationScopeSchema>

export type PegolottiBasketPreferencesUpdate = z.infer<
  typeof pegolottiBasketPreferencesUpdateSchema
>

export type PegolottiBasketPreferenceChange =
  | { offerPrices: PegolottiBasketPreferences['offerPrices'] }
  | { supplierId: PegolottiLiveSupplierId; minimumScope: PegolottiSupplierMinimumScope }
  | { supplierId: PegolottiLiveSupplierId; fulfillment: PegolottiPriceFulfillment }
  | { habitualNeeds: boolean }

export type PegolottiBasketPreferencesView = PegolottiBasketPreferences & {
  /** Suppliers whose portal minimum was read for one category, with those categories. */
  categoryMinimums: Partial<Record<PegolottiLiveSupplierId, string[]>>
  /** Suppliers whose catalogue shows both a delivery and a pickup price. */
  dualPriceSuppliers: PegolottiLiveSupplierId[]
}

export type PegolottiBasketPreferencesApi = {
  basketPreferences(): Promise<PegolottiBasketPreferencesView>
  saveBasketPreferences(
    input: PegolottiBasketPreferencesUpdate
  ): Promise<PegolottiBasketPreferencesView>
}

export function pegolottiSupplierMinimumScope(
  preferences: Pick<PegolottiBasketPreferences, 'minimumScopes'>,
  supplier: PegolottiLiveSupplierId
): PegolottiSupplierMinimumScope {
  return preferences.minimumScopes[supplier] ?? 'order'
}

/** Delivery prices unless the owner chose pickup for this order or as the supplier's habit. */
export function pegolottiPriceFulfillment(
  preferences: Pick<PegolottiBasketPreferences, 'fulfillments'>,
  supplier: PegolottiLiveSupplierId,
  order?: PegolottiOrderFulfillments
): PegolottiPriceFulfillment {
  return order?.[supplier] ?? preferences.fulfillments[supplier] ?? 'delivery'
}

/** The delivery or pickup basis each supplier's lines were priced at in a calculated order. */
export function pegolottiResultFulfillments(
  result: PegolottiBasketResult | null
): PegolottiOrderFulfillments {
  const lines = result && 'lines' in result ? result.lines : []
  return Object.fromEntries(
    lines.flatMap(({ supplierId, priceFulfillment }) =>
      priceFulfillment ? [[supplierId, priceFulfillment]] : []
    )
  )
}
